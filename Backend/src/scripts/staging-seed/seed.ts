// Motor del seed: contexto (lectura), plan con hash (dry-run) y apply idempotente/reanudable.
//
// Prisma directo vs. servicios:
//  - Planes de pago y pagos: pago.service (createPlanPagoInicial, registrarPagoEnVenta), que validan
//    montos y recalculan cuotas, saldos y estado de cobro igual que la aplicación.
//  - Resto: Prisma directo dentro de una transacción por unidad. Los servicios de reservas, prioridades,
//    promociones y ventas usan "ahora" (p. ej. createPrioridad exige fechaFin futura) y no admiten
//    estados históricos (expiradas, finalizadas, canceladas) sin manipular el reloj. Las reglas que
//    aplican esos servicios se replican y se comprueban después con verify.ts.

import { createHash } from 'node:crypto';
import prisma from '../../config/prisma';
import { Prisma } from '../../generated/prisma';
import { createPlanPagoInicial, registrarPagoEnVenta } from '../../services/pago.service';
import { hashPassword } from '../../services/password.service';
import { createPlanPagoSchema, registrarPagoSchema } from '../../validations/pago.validation';
import { asignarSlots, buildDataset, descripcionDemo, type Dataset, type InmoKey, type VentaSeed } from './dataset';
import { lotesFinales, type LoteFinal } from './estadoFinal';
import { MAPA_LOTES, type LoteMapa } from './mapa-lotes';
import { DEMO_LOTE_PREFIX, isDemoEmail, isDemoInmobiliaria } from './markers';
import { generarPassword, sellarCredenciales, type CredencialDemo } from './credentials';

export const log = (event: string, data: Record<string, unknown> = {}) =>
    console.log(JSON.stringify({ seed: 'staging-seed', event, ...data }));

export type Ctx = {
    ds: Dataset;
    asignacion: Map<string, LoteMapa>;
    finales: LoteFinal[];
    finalPorSlot: Map<string, LoteFinal>;
    ocupados: Set<string>;
    actorEmail: string;
};

export async function loadContext(now: Date): Promise<Ctx> {
    const ds = buildDataset(now);
    const existentes = await prisma.lote.findMany({ where: { mapId: { in: MAPA_LOTES.map((l) => l.mapId) } }, select: { mapId: true, descripcion: true } });
    const ocupados = new Set(existentes.filter((l) => !(l.descripcion ?? '').startsWith(DEMO_LOTE_PREFIX)).map((l) => l.mapId!));
    const asignacion = asignarSlots(ds.slots, ocupados);
    const finales = lotesFinales(ds, asignacion, MAPA_LOTES.filter((l) => !ocupados.has(l.mapId)));
    const finalPorSlot = new Map(finales.filter((f) => f.slot).map((f) => [f.slot!, f]));
    const actorEmail = ds.users.find((u) => u.key === 'ADMIN')!.email;
    return { ds, asignacion, finales, finalPorSlot, ocupados, actorEmail };
}

// ---------------------------------------------------------------------------------------------
// Plan (solo lectura)
// ---------------------------------------------------------------------------------------------
export type Op = { fase: string; clave: string; accion: 'crear' | 'existe' | 'conflicto' | 'actualizar'; detalle?: string };
export type Plan = { referencia: string; ops: Op[]; resumen: Record<string, Record<string, number>>; conflictos: Op[]; hash: string };

export async function buildPlan(ctx: Ctx, opts: { rotatePasswords?: boolean } = {}): Promise<Plan> {
    const { ds } = ctx;
    const ops: Op[] = [];
    const add = (fase: string, clave: string, accion: Op['accion'], detalle?: string) => ops.push({ fase, clave, accion, ...(detalle ? { detalle } : {}) });

    const users = await prisma.user.findMany({ select: { email: true } });
    for (const u of ds.users) {
        const byEmail = users.find((x) => x.email === u.email);
        if (byEmail) add('usuarios', u.email, opts.rotatePasswords ? 'actualizar' : 'existe', opts.rotatePasswords ? 'nueva contraseña' : undefined);
        else add('usuarios', u.email, 'crear', u.role);
    }
    const inmos = await prisma.inmobiliaria.findMany({ select: { nombre: true, razonSocial: true } });
    for (const i of ds.inmobiliarias) {
        if (inmos.some((x) => x.razonSocial === i.razonSocial)) add('inmobiliarias', i.razonSocial, 'existe');
        else if (inmos.some((x) => x.nombre === i.nombre && !isDemoInmobiliaria(x.razonSocial))) add('inmobiliarias', i.nombre, 'conflicto', 'nombre usado por una inmobiliaria existente');
        else add('inmobiliarias', i.razonSocial, 'crear');
    }
    const personas = new Set((await prisma.persona.findMany({ where: { identificadorTipo: 'OTRO', identificadorValor: { in: ds.personas.map((p) => p.identificadorValor) } }, select: { identificadorValor: true } })).map((p) => p.identificadorValor));
    for (const p of ds.personas) add('personas', p.identificadorValor, personas.has(p.identificadorValor) ? 'existe' : 'crear');

    const fracciones = new Set((await prisma.fraccion.findMany({ select: { numero: true } })).map((f) => f.numero));
    for (const f of [...new Set(MAPA_LOTES.map((l) => l.fraccion))]) add('fracciones', `Fraccion ${f}`, fracciones.has(f) ? 'existe' : 'crear');

    const lotes = new Set((await prisma.lote.findMany({ where: { mapId: { in: ctx.finales.map((f) => f.mapId) } }, select: { mapId: true } })).map((l) => l.mapId));
    for (const m of ctx.ocupados) add('lotes', m, 'existe', 'lote preexistente que no es del seed: se preserva y no se usa');
    for (const f of ctx.finales) add('lotes', f.mapId, lotes.has(f.mapId) ? 'existe' : 'crear', f.slot ? `${f.slot} ${f.estado}` : f.estado);

    const numeros = async (model: 'reserva' | 'venta' | 'prioridad', lista: string[]) => {
        const rows = model === 'reserva' ? await prisma.reserva.findMany({ where: { numero: { in: lista } }, select: { numero: true } })
            : model === 'venta' ? await prisma.venta.findMany({ where: { numero: { in: lista } }, select: { numero: true } })
                : await prisma.prioridad.findMany({ where: { numero: { in: lista } }, select: { numero: true } });
        return new Set(rows.map((r) => r.numero));
    };
    const pri = await numeros('prioridad', ds.prioridades.map((p) => p.numero));
    for (const p of ds.prioridades) add('prioridades', p.numero, pri.has(p.numero) ? 'existe' : 'crear', `${p.estado} → ${ctx.finalPorSlot.get(p.slot)!.mapId}`);
    const res = await numeros('reserva', ds.reservas.map((r) => r.numero));
    for (const r of ds.reservas) add('reservas', r.numero, res.has(r.numero) ? 'existe' : 'crear', `${r.estado} → ${ctx.finalPorSlot.get(r.slot)!.mapId}`);
    const vta = await numeros('venta', ds.ventas.map((v) => v.numero));
    const ventasDb = await prisma.venta.findMany({ where: { numero: { in: ds.ventas.map((v) => v.numero) } }, select: { numero: true, estado: true, planPagos: { select: { id: true } } } });
    const pagosDb = new Set((await prisma.pagoRegistrado.findMany({ where: { referencia: { in: ds.ventas.flatMap((v) => v.plan?.pagos.map((p) => p.referencia) ?? []) } }, select: { referencia: true } })).map((p) => p.referencia));
    for (const v of ds.ventas) {
        add('ventas', v.numero, vta.has(v.numero) ? 'existe' : 'crear', `${v.estado} → ${ctx.finalPorSlot.get(v.slot)!.mapId}`);
        const db = ventasDb.find((x) => x.numero === v.numero);
        if (v.plan) add('planes', v.numero, db && db.planPagos.length > 0 ? 'existe' : 'crear', `${v.plan.tipoFinanciacion} ${v.plan.cuotas.length} cuotas`);
        for (const p of v.plan?.pagos ?? []) add('pagos', p.referencia, pagosDb.has(p.referencia) ? 'existe' : 'crear');
        if (v.estado === 'CANCELADA') add('cancelaciones', v.numero, db?.estado === 'CANCELADA' ? 'existe' : 'crear');
    }
    const promos = await prisma.promocion.findMany({ where: { explicacion: { in: ds.promociones.map((p) => p.explicacion) } }, select: { explicacion: true, loteId: true } });
    for (const p of ds.promociones) add('promociones', p.key, promos.some((x) => x.explicacion === p.explicacion) ? 'existe' : 'crear', `${p.activa ? 'vigente' : 'finalizada'} → ${ctx.finalPorSlot.get(p.slot)!.mapId}`);
    const alqDb = await prisma.alquiler.findMany({
        where: { lote: { mapId: { in: ds.ventas.map((v) => ctx.finalPorSlot.get(v.slot)!.mapId) } } },
        select: { estado: true, lote: { select: { mapId: true } }, inquilino: { select: { identificadorValor: true } } },
    });
    for (const op of clasificarAlquileres(ds, (slot) => ctx.finalPorSlot.get(slot)!.mapId,
        alqDb.map((x) => ({ mapId: x.lote.mapId!, inquilino: x.inquilino.identificadorValor, estado: x.estado })))) add('alquileres', op.clave, op.accion, op.detalle);

    const resumen: Plan['resumen'] = {};
    for (const o of ops) { resumen[o.fase] ??= {}; resumen[o.fase][o.accion] = (resumen[o.fase][o.accion] ?? 0) + 1; }
    const referencia = ds.referencia.toISOString().slice(0, 10);
    const hash = createHash('sha256').update(JSON.stringify({ referencia, asignacion: [...ctx.asignacion].map(([s, l]) => [s, l.mapId]), ops })).digest('hex').slice(0, 16);
    return { referencia, ops, resumen, conflictos: ops.filter((o) => o.accion === 'conflicto'), hash };
}

// ---------------------------------------------------------------------------------------------
// Apply (idempotente: cada paso busca su clave natural; reanudable: unidades transaccionales)
// ---------------------------------------------------------------------------------------------
type Ids = { users: Map<string, number>; inmos: Map<InmoKey, { id: number; nombre: string }>; personas: Map<string, number>; lotes: Map<string, number>; fracciones: Map<number, number> };

export async function applyPlan(ctx: Ctx, plan: Plan, opts: { publicKeyB64?: string; rotatePasswords?: boolean }): Promise<void> {
    if (plan.conflictos.length > 0) throw new Error(`El plan tiene ${plan.conflictos.length} conflicto(s): no se aplica`);
    const necesitaClave = plan.ops.some((o) => o.fase === 'usuarios' && (o.accion === 'crear' || o.accion === 'actualizar'));
    if (necesitaClave && !opts.publicKeyB64) throw new Error('Faltan credenciales a crear y no hay SEED_CREDENTIALS_PUBLIC_KEY: no se escribe nada');
    const { ds } = ctx;
    const ids: Ids = { users: new Map(), inmos: new Map(), personas: new Map(), lotes: new Map(), fracciones: new Map() };

    // 1. Inmobiliarias (antes que sus usuarios: una cuenta INMOBILIARIA no existe sin inmobiliaria)
    for (const i of ds.inmobiliarias) {
        let row = await prisma.inmobiliaria.findFirst({ where: { razonSocial: i.razonSocial } });
        if (!row) {
            row = await prisma.inmobiliaria.create({ data: {
                nombre: i.nombre, razonSocial: i.razonSocial, comxventa: i.comxventa, contacto: i.contacto,
                maxPrioridadesActivas: i.maxPrioridadesActivas, createdAt: new Date(ds.referencia.getTime() - 270 * 86400000),
            } });
        }
        ids.inmos.set(i.key, { id: row.id, nombre: row.nombre });
    }
    log('fase', { fase: 'inmobiliarias' });

    // 2. Usuarios (el administrador existente no se toca: solo se buscan correos demo.*@example.com)
    const inmoDe = new Map(ds.inmobiliarias.map((i) => [i.userKey, ids.inmos.get(i.key)!.id]));
    const credenciales: CredencialDemo[] = [];
    for (const u of ds.users) {
        if (!isDemoEmail(u.email)) throw new Error('usuario fuera del marcador demo');
        const existente = await prisma.user.findUnique({ where: { email: u.email } });
        if (existente && !opts.rotatePasswords) { ids.users.set(u.key, existente.id); continue; }
        const password = generarPassword();
        const hash = await hashPassword(password);
        const row = existente
            // Conserva id, rol y relaciones. Las sesiones y los enlaces anteriores dejan de valer.
            ? await prisma.user.update({ where: { id: existente.id }, data: {
                password: hash,
                sesiones: { updateMany: { where: { revokedAt: null }, data: { revokedAt: new Date() } } },
                enlaces: { updateMany: { where: { consumedAt: null, revokedAt: null }, data: { revokedAt: new Date() } } },
            } })
            : await prisma.user.create({ data: {
                email: u.email, username: u.username, role: u.role, password: hash,
                inmobiliariaId: inmoDe.get(u.key) ?? null, estado: 'ACTIVO', activadoAt: new Date(),
            } });
        ids.users.set(u.key, row.id);
        credenciales.push({ email: u.email, username: u.username, role: u.role, password });
    }
    if (credenciales.length > 0) {
        // Se emite apenas se crean: si una fase posterior falla, las contraseñas no se pierden.
        log('credentials-envelope', { usuarios: credenciales.length, sobre: sellarCredenciales(opts.publicKeyB64!, credenciales) });
        for (const c of credenciales) c.password = '';
    }
    log('fase', { fase: 'usuarios', nuevos: credenciales.length });

    // 3. Personas (en dos pasos: altas y luego vínculo con el jefe de familia)
    const ahora = new Date();
    for (const p of ds.personas) {
        const existente = await prisma.persona.findUnique({ where: { identificadorTipo_identificadorValor: { identificadorTipo: 'OTRO', identificadorValor: p.identificadorValor } } });
        const row = existente ?? await prisma.persona.create({ data: {
            identificadorTipo: 'OTRO', identificadorValor: p.identificadorValor, nombre: p.nombre ?? null, apellido: p.apellido ?? null,
            razonSocial: p.razonSocial ?? null, email: p.email, categoria: p.categoria, inmobiliariaId: p.inmo ? ids.inmos.get(p.inmo)!.id : null,
            estadoOperativo: p.fechaBaja ? 'ELIMINADO' : 'OPERATIVO', fechaBaja: p.fechaBaja ?? null, updateAt: ahora,
        } });
        ids.personas.set(p.key, row.id);
    }
    for (const p of ds.personas.filter((x) => x.jefe)) {
        await prisma.persona.updateMany({ where: { id: ids.personas.get(p.key)!, jefeDeFamiliaId: null }, data: { jefeDeFamiliaId: ids.personas.get(p.jefe!)!, updateAt: ahora } });
    }
    log('fase', { fase: 'personas', total: ids.personas.size });

    // 4. Fracciones (se reutilizan las existentes; nunca se modifican)
    for (const f of [...new Set(MAPA_LOTES.map((l) => l.fraccion))]) {
        const row = await prisma.fraccion.upsert({ where: { numero: f }, update: {}, create: { numero: f } });
        ids.fracciones.set(f, row.id);
    }

    // 5. Lotes del mapa (solo mapId libres; createMany con skipDuplicates por mapId único)
    const promoActiva = new Map(ds.promociones.filter((p) => p.activa).map((p) => [p.slot, p.precioPromocional]));
    const data = ctx.finales.map((f) => ({
        numero: f.numero, mapId: f.mapId, tipo: 'LOTE_VENTA' as const, descripcion: descripcionDemo(f), estado: f.estado, subestado: f.subestado,
        frente: f.frente, fondo: f.fondo, superficie: f.superficie, deuda: f.deuda,
        precio: f.slot && promoActiva.has(f.slot) ? promoActiva.get(f.slot)! : f.precio,
        fraccionId: ids.fracciones.get(f.fraccion)!, propietarioId: ids.personas.get(f.propietario)!, createdAt: new Date(ds.referencia.getTime() - 280 * 86400000),
    }));
    const creados = await prisma.lote.createMany({ data, skipDuplicates: true });
    for (const l of await prisma.lote.findMany({ where: { mapId: { in: ctx.finales.map((f) => f.mapId) } }, select: { id: true, mapId: true } })) ids.lotes.set(l.mapId!, l.id);
    // Copropietarios (#427): createMany no admite relaciones M:N. connect es idempotente (re-ejecución).
    for (const f of ctx.finales.filter((x) => x.copropietarios.length > 0)) {
        await prisma.lote.update({
            where: { id: ids.lotes.get(f.mapId)! },
            data: { copropietarios: { connect: f.copropietarios.map((c) => ({ id: ids.personas.get(c)! })) } },
        });
    }
    log('fase', { fase: 'lotes', nuevos: creados.count });
    const loteId = (slot: string) => ids.lotes.get(ctx.finalPorSlot.get(slot)!.mapId)!;

    // 6. Prioridades
    for (const p of ds.prioridades) {
        if (await prisma.prioridad.findUnique({ where: { numero: p.numero } })) continue;
        await prisma.prioridad.create({ data: {
            numero: p.numero, loteId: loteId(p.slot), estado: p.estado, ownerType: p.owner, inmobiliariaId: p.inmo ? ids.inmos.get(p.inmo)!.id : null,
            fechaInicio: p.fechaInicio, fechaFin: p.fechaFin, loteEstadoAlCrear: 'DISPONIBLE', createdAt: p.fechaInicio,
        } });
    }
    log('fase', { fase: 'prioridades' });

    // 7. Reservas no consumidas (las consumidas se crean con su venta)
    const crearReserva = async (tx: Prisma.TransactionClient, key: string, ventaId: number | null) => {
        const r = ds.reservas.find((x) => x.key === key)!;
        const inmo = r.inmo ? ids.inmos.get(r.inmo)! : null;
        await tx.reserva.create({ data: {
            numero: r.numero, fechaReserva: r.fechaReserva, estado: r.estado, estadoOperativo: 'OPERATIVO', loteId: loteId(r.slot),
            clienteId: ids.personas.get(r.cliente)!, inmobiliariaId: inmo?.id ?? null, sena: r.sena, fechaFinReserva: r.fechaFinReserva,
            loteEstadoAlCrear: r.loteEstadoAlCrear, ofertaInicial: r.ofertas[0].monto, ofertaActual: r.ofertas[r.ofertas.length - 1].monto,
            moneda: r.moneda ?? 'USD', monedaSena: r.moneda ?? 'USD',
            ventaId, createdAt: r.fechaReserva,
            ofertas: { create: r.ofertas.map((o) => ({
                monto: o.monto, motivo: o.motivo, ownerType: o.owner, createdAt: o.fecha,
                nombreEfector: o.owner === 'INMOBILIARIA' ? inmo!.nombre : 'La Federala', efectorId: o.owner === 'INMOBILIARIA' ? inmo!.id : null,
            })) },
        } });
    };
    for (const r of ds.reservas.filter((x) => !x.consumidaPor)) {
        if (await prisma.reserva.findUnique({ where: { numero: r.numero } })) continue;
        await prisma.$transaction((tx) => crearReserva(tx, r.key, null));
    }
    log('fase', { fase: 'reservas' });

    // 8. Ventas (+ reserva consumida en la misma transacción), planes y pagos por pago.service, cancelación
    const actor = { email: ctx.actorEmail, role: 'ADMINISTRADOR' };
    for (const v of ds.ventas) await applyVenta(v, ids, loteId, crearReserva, actor);
    log('fase', { fase: 'ventas' });

    // 9. Promociones
    for (const p of ds.promociones) {
        if (await prisma.promocion.findFirst({ where: { explicacion: p.explicacion } })) continue;
        await prisma.promocion.create({ data: {
            loteId: loteId(p.slot), precioAnterior: ctx.finalPorSlot.get(p.slot)!.precio, precioPromocional: p.precioPromocional,
            estadoAnterior: 'DISPONIBLE', inicio: p.inicio, fin: p.fin, activa: p.activa, explicacion: p.explicacion, createdAt: p.inicio,
        } });
    }
    log('fase', { fase: 'promociones' });

    // 10. Alquileres (sobre lotes escriturados; un solo ACTIVO por lote)
    await applyAlquileres(ds, loteId, (key) => ids.personas.get(key)!);
    log('fase', { fase: 'alquileres' });
}

// Un alquiler del dataset se identifica por (lote, inquilino demo), no por fechaInicio: las fechas son
// relativas al día de ejecución y cambian entre corridas. Cada inquilino demo alquila un único lote.
type AlquilerExistente = { mapId: string; inquilino: string; estado: string };

export function clasificarAlquileres(ds: Dataset, mapIdDe: (slot: string) => string, existentes: AlquilerExistente[]): Op[] {
    const ops: Op[] = [];
    for (const v of ds.ventas) for (const a of v.alquileres) {
        const mapId = mapIdDe(v.slot);
        const inquilino = ds.personas.find((p) => p.key === a.inquilino)!.identificadorValor;
        const clave = `${v.key}-${a.inquilino}`;
        const estado = a.fechaFin ? 'FINALIZADO' : 'ACTIVO';
        if (existentes.some((x) => x.mapId === mapId && x.inquilino === inquilino)) ops.push({ fase: 'alquileres', clave, accion: 'existe', detalle: estado });
        else if (!a.fechaFin && existentes.some((x) => x.mapId === mapId && x.estado === 'ACTIVO')) ops.push({ fase: 'alquileres', clave, accion: 'conflicto', detalle: `${mapId} ya tiene un alquiler ACTIVO ajeno al dataset` });
        else ops.push({ fase: 'alquileres', clave, accion: 'crear', detalle: estado });
    }
    return ops;
}

export async function applyAlquileres(ds: Dataset, loteId: (slot: string) => number, personaId: (key: string) => number): Promise<void> {
    for (const v of ds.ventas) for (const a of v.alquileres) {
        const id = loteId(v.slot);
        const inquilinoId = personaId(a.inquilino);
        if (await prisma.alquiler.findFirst({ where: { loteId: id, inquilinoId }, select: { id: true } })) continue;
        if (!a.fechaFin && await prisma.alquiler.findFirst({ where: { loteId: id, estado: 'ACTIVO' }, select: { id: true } })) {
            throw new Error(`El lote ${id} ya tiene un alquiler ACTIVO ajeno al dataset: no se crea otro`);
        }
        await prisma.alquiler.create({ data: { loteId: id, inquilinoId, estado: a.fechaFin ? 'FINALIZADO' : 'ACTIVO', fechaInicio: a.fechaInicio, fechaFin: a.fechaFin, createdAt: a.fechaInicio } });
    }
}

async function applyVenta(v: VentaSeed, ids: Ids, loteId: (slot: string) => number,
    crearReserva: (tx: Prisma.TransactionClient, key: string, ventaId: number) => Promise<void>, actor: { email: string; role: string }) {
    let venta = await prisma.venta.findUnique({ where: { numero: v.numero }, select: { id: true, estado: true } });
    if (!venta) {
        venta = await prisma.$transaction(async (tx) => {
            const created = await tx.venta.create({ data: {
                numero: v.numero, loteId: loteId(v.slot), fechaVenta: v.fechaVenta, monto: v.monto, moneda: v.moneda,
                // Una venta cancelada nace activa: los pagos se registran antes de cancelarla (pago.service rechaza pagos sobre CANCELADA).
                estado: v.estado === 'CANCELADA' ? 'INICIADA' : v.estado, estadoCobro: 'PENDIENTE',
                plazoEscritura: v.plazoEscritura, fechaEscrituraReal: v.fechaEscrituraReal, tipoPago: v.tipoPago,
                compradorId: ids.personas.get(v.compradores[0])!, inmobiliariaId: v.inmo ? ids.inmos.get(v.inmo)!.id : null,
                compradores: { connect: v.compradores.map((c) => ({ id: ids.personas.get(c)! })) }, createdAt: v.fechaVenta,
            }, select: { id: true, estado: true } });
            if (v.reserva) await crearReserva(tx, v.reserva, created.id);
            return created;
        });
    }
    if (v.plan) {
        const tienePlan = await prisma.planPago.findFirst({ where: { ventaId: venta.id }, select: { id: true } });
        if (!tienePlan) {
            const payload = createPlanPagoSchema.parse({
                nombre: v.plan.nombre, tipoFinanciacion: v.plan.tipoFinanciacion, moneda: v.plan.moneda, cantidadCuotas: v.plan.cuotas.length,
                montoTotalPlanificado: v.plan.montoTotalPlanificado, fechaInicio: v.plan.fechaInicio.toISOString(),
                montoAnticipo: v.plan.tipoFinanciacion === 'CONTADO' ? undefined : v.plan.montoAnticipo,
                descripcion: 'Plan de pago ficticio de demostración',
                cuotas: v.plan.cuotas.map((c) => ({ numeroCuota: c.numeroCuota, tipoCuota: c.tipoCuota, fechaVencimiento: c.fechaVencimiento.toISOString(), montoOriginal: c.montoOriginal })),
            });
            await createPlanPagoInicial(venta.id, payload as any, actor);
        }
        const cuotas = await prisma.cuotaPlanPago.findMany({ where: { planPago: { ventaId: venta.id, esVigente: true } }, select: { id: true, numeroCuota: true } });
        for (const p of v.plan.pagos) {
            if (await prisma.pagoRegistrado.findFirst({ where: { referencia: p.referencia }, select: { id: true } })) continue;
            const payload = registrarPagoSchema.parse({
                cuotaId: cuotas.find((c) => c.numeroCuota === p.numeroCuota)!.id, fechaPago: p.fechaPago.toISOString(), monto: p.monto,
                medioPago: p.medioPago, referencia: p.referencia, observacion: 'Pago ficticio de demostración',
            });
            await registrarPagoEnVenta(venta.id, payload as any, actor);
        }
    }
    if (v.estado === 'CANCELADA' && venta.estado !== 'CANCELADA') {
        await prisma.venta.update({ where: { id: venta.id }, data: { estado: 'CANCELADA', fechaCancelacion: v.fechaCancelacion, motivoCancelacion: v.motivoCancelacion, updateAt: new Date() } });
    }
}
