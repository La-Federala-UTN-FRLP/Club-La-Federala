// Limpieza selectiva del dataset de demostración: solo filas con marcador demo, en orden de
// dependencias y dentro de una transacción. Nunca trunca ni borra datos sin marcador: si un dato
// ajeno (creado durante QA, por ejemplo) depende de una fila demo, la limpieza se bloquea y lo informa.
// Los archivos se purgan antes por la API (documents.ts cleanup), que borra objeto y metadata juntos.

import { createHash } from 'node:crypto';
import prisma from '../../config/prisma';
import { DEMO_ARCHIVO_PREFIX, DEMO_EMAIL_DOMAIN, DEMO_EMAIL_PREFIX, DEMO_INMO_SUFFIX, DEMO_LOTE_PREFIX, DEMO_NUMERO_PREFIX, DEMO_PAGO_PREFIX, DEMO_PERSONA_PREFIX, DEMO_PROMO_PREFIX } from './markers';

const demoNum = { startsWith: DEMO_NUMERO_PREFIX };
const demoUser = { email: { startsWith: DEMO_EMAIL_PREFIX, endsWith: `@${DEMO_EMAIL_DOMAIN}` } };
const demoPersona = { identificadorTipo: 'OTRO' as const, identificadorValor: { startsWith: DEMO_PERSONA_PREFIX } };
const demoInmo = { razonSocial: { endsWith: DEMO_INMO_SUFFIX } };
const demoLote = { descripcion: { startsWith: DEMO_LOTE_PREFIX } };

export async function cleanupPlan() {
    const [lotes, ventas, reservas, personas, inmos, users] = await Promise.all([
        prisma.lote.findMany({ where: demoLote, select: { id: true } }), prisma.venta.findMany({ where: { numero: demoNum }, select: { id: true } }),
        prisma.reserva.findMany({ where: { numero: demoNum }, select: { id: true } }), prisma.persona.findMany({ where: demoPersona, select: { id: true } }),
        prisma.inmobiliaria.findMany({ where: demoInmo, select: { id: true } }), prisma.user.findMany({ where: demoUser, select: { id: true, email: true } }),
    ]);
    const L = lotes.map((x) => x.id), V = ventas.map((x) => x.id), P = personas.map((x) => x.id), I = inmos.map((x) => x.id), U = users.map((x) => x.email);
    const notDemoNum = { NOT: { numero: demoNum } };

    const bloqueos: Record<string, number> = {
        'archivos en lotes demo (purgar antes por la API)': await prisma.archivos.count({ where: { idLoteAsociado: { in: L } } }),
        'archivos subidos por usuarios demo en otros lotes': await prisma.archivos.count({ where: { uploadedBy: { in: U }, idLoteAsociado: { notIn: L } } }),
        'reservas no demo sobre lotes, clientes o inmobiliarias demo': await prisma.reserva.count({ where: { ...notDemoNum, OR: [{ loteId: { in: L } }, { clienteId: { in: P } }, { inmobiliariaId: { in: I } }] } }),
        'ventas no demo sobre lotes, compradores o inmobiliarias demo': await prisma.venta.count({ where: { ...notDemoNum, OR: [{ loteId: { in: L } }, { compradorId: { in: P } }, { inmobiliariaId: { in: I } }, { compradores: { some: { id: { in: P } } } }] } }),
        'prioridades no demo sobre lotes o inmobiliarias demo': await prisma.prioridad.count({ where: { ...notDemoNum, OR: [{ loteId: { in: L } }, { inmobiliariaId: { in: I } }] } }),
        'promociones no demo sobre lotes demo': await prisma.promocion.count({ where: { loteId: { in: L }, NOT: { explicacion: { startsWith: DEMO_PROMO_PREFIX } } } }),
        'alquileres sobre lotes demo con inquilino no demo': await prisma.alquiler.count({ where: { loteId: { in: L }, inquilinoId: { notIn: P } } }),
        'alquileres de inquilinos demo en lotes no demo': await prisma.alquiler.count({ where: { inquilinoId: { in: P }, loteId: { notIn: L } } }),
        'pagos no demo sobre ventas demo': await prisma.pagoRegistrado.count({ where: { ventaId: { in: V }, NOT: { referencia: { startsWith: DEMO_PAGO_PREFIX } } } }),
        // Las correcciones de monto son historial (AI-063) y el dataset demo no las crea: la limpieza no las borra.
        'correcciones de monto sobre ventas demo': await prisma.correccionMontoVenta.count({ where: { ventaId: { in: V } } }),
        // La auditoría administrativa tampoco se borra: queda si alguien administró cuentas demo por la API.
        'eventos de auditoría de usuarios demo': await prisma.auditoriaUsuario.count({ where: { OR: [{ actor: demoUser }, { targetUser: demoUser }] } }),
        'usuarios no demo vinculados a inmobiliarias demo': await prisma.user.count({ where: { NOT: demoUser, inmobiliariaId: { in: I } } }),
        'personas no demo vinculadas a personas o inmobiliarias demo': await prisma.persona.count({ where: { NOT: demoPersona, OR: [{ jefeDeFamiliaId: { in: P } }, { inmobiliariaId: { in: I } }] } }),
        'lotes no demo con propietario, copropietario o inquilino demo': await prisma.lote.count({ where: { NOT: demoLote, OR: [{ propietarioId: { in: P } }, { inquilinoId: { in: P } }, { copropietarios: { some: { id: { in: P } } } }] } }),
    };
    const borrar = {
        pagos: await prisma.pagoRegistrado.count({ where: { ventaId: { in: V } } }),
        cuotas: await prisma.cuotaPlanPago.count({ where: { planPago: { ventaId: { in: V } } } }),
        planes: await prisma.planPago.count({ where: { ventaId: { in: V } } }),
        ofertas: await prisma.ofertaReserva.count({ where: { reservaId: { in: reservas.map((r) => r.id) } } }),
        reservas: reservas.length, ventas: V.length,
        prioridades: await prisma.prioridad.count({ where: { numero: demoNum } }),
        promociones: await prisma.promocion.count({ where: { explicacion: { startsWith: DEMO_PROMO_PREFIX } } }),
        alquileres: await prisma.alquiler.count({ where: { loteId: { in: L } } }),
        lotes: L.length, personas: P.length, inmobiliarias: I.length, usuarios: U.length,
    };
    const bloqueado = Object.values(bloqueos).some((v) => v > 0);
    const hash = createHash('sha256').update(JSON.stringify({ borrar, bloqueos, L, V, P, I, U })).digest('hex').slice(0, 16);
    return { borrar, bloqueos, bloqueado, hash };
}

export async function cleanupApply(confirm: string) {
    const plan = await cleanupPlan();
    if (plan.bloqueado) throw new Error('Limpieza bloqueada por datos no demo que dependen del dataset (ver cleanup-plan)');
    if (plan.hash !== confirm) throw new Error('El --confirm no coincide con el plan de limpieza actual: volver a ejecutar cleanup-plan');
    const archivosDemo = await prisma.archivos.count({ where: { nombreArchivo: { startsWith: DEMO_ARCHIVO_PREFIX } } });
    if (archivosDemo > 0) throw new Error('Quedan archivos demo: purgarlos primero por la API');

    const res = await prisma.$transaction(async (tx) => {
        const V = (await tx.venta.findMany({ where: { numero: demoNum }, select: { id: true } })).map((x) => x.id);
        const R = (await tx.reserva.findMany({ where: { numero: demoNum }, select: { id: true } })).map((x) => x.id);
        const L = (await tx.lote.findMany({ where: demoLote, select: { id: true } })).map((x) => x.id);
        const out: Record<string, number> = {};
        out.pagos = (await tx.pagoRegistrado.deleteMany({ where: { ventaId: { in: V } } })).count;
        out.cuotas = (await tx.cuotaPlanPago.deleteMany({ where: { planPago: { ventaId: { in: V } } } })).count;
        out.planes = (await tx.planPago.deleteMany({ where: { ventaId: { in: V } } })).count;
        out.ofertas = (await tx.ofertaReserva.deleteMany({ where: { reservaId: { in: R } } })).count;
        out.reservas = (await tx.reserva.deleteMany({ where: { id: { in: R } } })).count;
        out.ventas = (await tx.venta.deleteMany({ where: { id: { in: V } } })).count;
        out.prioridades = (await tx.prioridad.deleteMany({ where: { numero: demoNum } })).count;
        out.promociones = (await tx.promocion.deleteMany({ where: { explicacion: { startsWith: DEMO_PROMO_PREFIX } } })).count;
        out.alquileres = (await tx.alquiler.deleteMany({ where: { loteId: { in: L } } })).count;
        out.lotes = (await tx.lote.deleteMany({ where: { id: { in: L } } })).count;
        await tx.persona.updateMany({ where: demoPersona, data: { jefeDeFamiliaId: null } });
        out.personas = (await tx.persona.deleteMany({ where: demoPersona })).count;
        out.usuarios = (await tx.user.deleteMany({ where: demoUser })).count;
        out.inmobiliarias = (await tx.inmobiliaria.deleteMany({ where: demoInmo })).count;
        for (const [k, v] of Object.entries(out)) {
            if (v !== (plan.borrar as Record<string, number>)[k]) throw new Error(`Conteo de ${k} distinto del plan (${v}): se revierte`);
        }
        return out;
    }, { timeout: 60_000 });
    return res;
}
