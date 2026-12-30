// AI-067 — modelo comercial de monedas. PostgreSQL real y services reales, sin conversiones.
// - Reserva y venta con moneda pactada; la venta desde reserva la hereda. El plan tiene moneda propia
//   (AI-071, ver planes.monedaPropia.int.test.ts); sin moneda explícita toma la de la venta.
// - Rectificaciones antes de compromisos (venta directa sin financiación ni documentos; reserva sin seña,
//   venta ni negociación) y sus rechazos.
// - Concurrencia: rectificación vs alta de plan, vs venta desde la reserva y vs documento contractual.
// - Revisión M3 por moneda y reporte de ventas por Venta.moneda.
// - Migración 20261214120000: backfill determinista y detención ante una contradicción.
import fs from 'fs';
import path from 'path';
import { Prisma } from '../../src/generated/prisma';
import { createVenta, getVentaById, updateVenta } from '../../src/services/venta.service';
import { createReserva, updateReserva, createOfertaReserva } from '../../src/services/reserva.service';
import { createPlanPagoInicial } from '../../src/services/pago.service';
import { evaluarBaseFinanciacion } from '../../src/services/pago.shared';
import { saveFileMetadata } from '../../src/services/file.service';
import { fechaCorte, getReporteVentas } from '../../src/services/reporte.service';
import {
    bloquearLote, crearLote, crearPersona, esperarBloqueados, prisma, resetDb, resultado, retenerLock,
} from './support/db';

const ADMIN = { role: 'ADMINISTRADOR' } as const;
const DIA = 86_400_000;
let n = 0;
const sig = () => ++n;

const bloquearVenta = (ventaId: number) => (tx: typeof prisma) =>
    tx.$queryRaw`SELECT "id" FROM "Venta" WHERE "id" = ${ventaId} FOR UPDATE`;

async function ventaDirecta(moneda: 'ARS' | 'USD' | undefined, monto = 9000) {
    const lote = await crearLote();
    const comprador = await crearPersona();
    const venta = await createVenta({
        loteId: lote.id, compradorId: comprador.id, numero: `VM-${sig()}`, fechaVenta: new Date().toISOString(),
        monto, tipoPago: 'CUOTAS', ...(moneda ? { moneda } : {}),
    } as any);
    return { ventaId: venta.id, loteId: lote.id };
}

const planPayload = (monto: number, moneda?: 'ARS' | 'USD') => ({
    nombre: 'Plan', tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: 1, montoTotalPlanificado: monto,
    fechaInicio: new Date().toISOString(), ...(moneda ? { moneda } : {}),
    cuotas: [{ numeroCuota: 1, tipoCuota: 'CUOTA', montoOriginal: monto, fechaVencimiento: new Date(Date.now() + 30 * DIA).toISOString() }],
}) as any;

async function reservaCon(moneda: 'ARS' | 'USD' | undefined, extra: Record<string, unknown> = {}) {
    const lote = await crearLote();
    const cliente = await crearPersona();
    const reserva = await createReserva({
        fechaReserva: new Date().toISOString(), loteId: lote.id, clienteId: cliente.id, numero: `RM-${sig()}`,
        fechaFinReserva: new Date(Date.now() + 15 * DIA).toISOString(), ofertaInicial: 10000,
        ...(moneda ? { moneda } : {}), ...extra,
    } as any, ADMIN);
    const vender = (body: Record<string, unknown> = {}) => createVenta({
        loteId: lote.id, compradorId: cliente.id, numero: `VR-${sig()}`, fechaVenta: new Date().toISOString(),
        monto: 10000, tipoPago: 'CUOTAS', ...body,
    } as any);
    return { reservaId: reserva.id as number, loteId: lote.id, vender };
}

beforeEach(async () => {
    await resetDb();
});

afterAll(async () => {
    await prisma.$disconnect();
});

describe('venta: moneda pactada y herencia', () => {
    test('venta directa: USD por defecto o ARS explícita, aunque el lote esté en USD; sin conversión', async () => {
        const usd = await ventaDirecta(undefined);
        const ars = await ventaDirecta('ARS', 45600000);
        expect((await getVentaById(usd.ventaId) as any).moneda).toBe('USD');
        const v: any = await getVentaById(ars.ventaId);
        expect([v.moneda, new Prisma.Decimal(v.monto).toFixed(2)]).toEqual(['ARS', '45600000.00']);
    });

    // AI-071 (reemplaza la herencia obligatoria de AI-067): el plan tiene moneda propia. Sin moneda
    // explícita toma la de la venta; los casos con otra moneda están en planes.monedaPropia.int.test.ts.
    test('el plan sin moneda explícita toma la de la venta', async () => {
        const { ventaId } = await ventaDirecta('ARS');
        const plan: any = await createPlanPagoInicial(ventaId, planPayload(9000));
        expect(plan.moneda).toBe('ARS');
    });

    test('venta desde una reserva: hereda su moneda; pedir otra → 400 sin consumir la reserva', async () => {
        const { reservaId, vender } = await reservaCon('ARS');
        await expect(vender({ moneda: 'USD' })).rejects.toMatchObject({ statusCode: 400 });
        expect((await prisma.reserva.findUniqueOrThrow({ where: { id: reservaId } })).ventaId).toBeNull();
        const venta = await vender();
        expect((venta as any).moneda).toBe('ARS');
    });
});

describe('rectificación de la moneda de una venta', () => {
    test('venta directa sin financiación: cambia moneda e importe juntos; sin importe → 400', async () => {
        const { ventaId } = await ventaDirecta('USD');
        await expect(updateVenta(ventaId, { moneda: 'ARS' } as any)).rejects.toMatchObject({ statusCode: 400 });
        const v: any = await updateVenta(ventaId, { moneda: 'ARS', monto: 12000000 } as any);
        expect([v.moneda, new Prisma.Decimal(v.monto).toFixed(2)]).toEqual(['ARS', '12000000.00']);
        // Reenviar la moneda vigente no es un cambio.
        await expect(updateVenta(ventaId, { moneda: 'ARS', tipoPago: 'CONTADO' } as any)).resolves.toMatchObject({ moneda: 'ARS' });
    });

    test.each([
        ['con un plan de pagos', 'plan'],
        ['con un boleto operativo', 'boleto'],
        ['desde una reserva', 'reserva'],
    ])('protegida %s → 409 sin cambios', async (_caso, situacion) => {
        let ventaId: number;
        if (situacion === 'reserva') {
            ventaId = (await (await reservaCon('USD')).vender()).id;
        } else {
            const d = await ventaDirecta('USD');
            ventaId = d.ventaId;
            if (situacion === 'plan') await createPlanPagoInicial(ventaId, planPayload(9000));
            if (situacion === 'boleto') {
                await saveFileMetadata({ filename: 'b.pdf', url: 'x', tipo: 'BOLETO', idLoteAsociado: d.loteId, ventaId } as any);
            }
        }
        await expect(updateVenta(ventaId, { moneda: 'ARS', monto: 1 } as any)).rejects.toMatchObject({ statusCode: 409 });
        const v = await prisma.venta.findUniqueOrThrow({ where: { id: ventaId } });
        expect(v.moneda).toBe('USD');
    });
});

describe('rectificación de la moneda de una reserva', () => {
    test('sin seña, venta ni negociación: cambia moneda, ofertas y el registro "Oferta Inicial"', async () => {
        const { reservaId } = await reservaCon('USD');
        await expect(updateReserva(reservaId, { moneda: 'ARS' } as any, ADMIN)).rejects.toMatchObject({ status: 400 });
        await expect(updateReserva(reservaId, { ofertaInicial: 5 } as any, ADMIN)).rejects.toMatchObject({ status: 400 });
        await updateReserva(reservaId, { moneda: 'ARS', ofertaInicial: 12500000 } as any, ADMIN);
        const r = await prisma.reserva.findUniqueOrThrow({ where: { id: reservaId }, include: { ofertas: true } });
        expect([r.moneda, r.ofertaInicial.toFixed(2), r.ofertaActual.toFixed(2)]).toEqual(['ARS', '12500000.00', '12500000.00']);
        expect(r.ofertas.map((o) => o.monto.toFixed(2))).toEqual(['12500000.00']);
    });

    test.each([
        ['con seña', 'sena'],
        ['con una contraoferta', 'negociacion'],
        ['consumida por una venta', 'consumida'],
    ])('protegida %s → 409 sin cambios', async (_caso, situacion) => {
        const { reservaId, vender } = await reservaCon('USD', situacion === 'sena' ? { sena: 1000 } : {});
        if (situacion === 'negociacion') await createOfertaReserva(reservaId, { monto: 11000, action: 'CONTRAOFERTAR' }, ADMIN);
        if (situacion === 'consumida') await vender();
        await expect(updateReserva(reservaId, { moneda: 'ARS', ofertaInicial: 1 } as any, ADMIN)).rejects.toMatchObject({ status: 409 });
        expect((await prisma.reserva.findUniqueOrThrow({ where: { id: reservaId } })).moneda).toBe('USD');
    });

    test('una oferta preparada en otra moneda (la reserva se rectificó) → 409 sin registrarla', async () => {
        const { reservaId } = await reservaCon('USD');
        await updateReserva(reservaId, { moneda: 'ARS', ofertaInicial: 12500000 } as any, ADMIN);
        await expect(createOfertaReserva(reservaId, { monto: 11000, action: 'CONTRAOFERTAR', moneda: 'USD' }, ADMIN))
            .rejects.toMatchObject({ status: 409 });
        expect(await prisma.ofertaReserva.count({ where: { reservaId } })).toBe(1);
    });
});

describe('concurrencia (locks existentes)', () => {
    test.each([['rectificación', 'rectifica'], ['alta del plan', 'plan']])(
        'rectificación de la venta vs alta de plan (llega antes: %s)', async (_c, primero) => {
            const { ventaId } = await ventaDirecta('USD');
            const lock = retenerLock(bloquearVenta(ventaId));
            await lock.tomado;
            const rect = () => resultado(updateVenta(ventaId, { moneda: 'ARS', monto: 12000000 } as any));
            const plan = () => resultado(createPlanPagoInicial(ventaId, planPayload(9000, 'USD')));
            const p1 = primero === 'rectifica' ? rect() : plan();
            await esperarBloqueados(1);
            const p2 = primero === 'rectifica' ? plan() : rect();
            await esperarBloqueados(2);
            lock.liberar();
            await lock.terminado;
            const [a, b] = [await p1, await p2];
            const [r, p] = primero === 'rectifica' ? [a, b] : [b, a];
            const venta = await prisma.venta.findUniqueOrThrow({ where: { id: ventaId } });
            const planes = await prisma.planPago.findMany({ where: { ventaId } });
            if (primero === 'rectifica') {
                expect(r.ok).toBe(true);
                expect(p).toMatchObject({ ok: false, error: { statusCode: 409 } });
                expect([venta.moneda, planes.length]).toEqual(['ARS', 0]);
            } else {
                expect(p.ok).toBe(true);
                expect(r).toMatchObject({ ok: false, error: { statusCode: 409 } });
                expect([venta.moneda, planes.map((x) => x.moneda)]).toEqual(['USD', ['USD']]);
            }
        });

    test.each([['rectificación', 'rectifica'], ['venta', 'venta']])(
        'rectificación de la reserva vs venta desde la reserva (llega antes: %s)', async (_c, primero) => {
            const { reservaId, loteId, vender } = await reservaCon('USD');
            const lock = retenerLock(bloquearLote(loteId));
            await lock.tomado;
            const rect = () => resultado(updateReserva(reservaId, { moneda: 'ARS', ofertaInicial: 12500000 } as any, ADMIN));
            const venta = () => resultado(vender());
            const p1 = primero === 'rectifica' ? rect() : venta();
            await esperarBloqueados(1);
            const p2 = primero === 'rectifica' ? venta() : rect();
            await esperarBloqueados(2);
            lock.liberar();
            await lock.terminado;
            const [a, b] = [await p1, await p2];
            const [r, v] = primero === 'rectifica' ? [a, b] : [b, a];
            const reserva = await prisma.reserva.findUniqueOrThrow({ where: { id: reservaId } });
            if (primero === 'rectifica') {
                expect(r.ok).toBe(true);
                expect(v).toMatchObject({ ok: false, error: { statusCode: 409 } });
                expect([reserva.moneda, reserva.ventaId, await prisma.venta.count()]).toEqual(['ARS', null, 0]);
            } else {
                expect(v.ok).toBe(true);
                expect(r).toMatchObject({ ok: false, error: { status: 409 } });
                const vta = await prisma.venta.findFirstOrThrow();
                expect([reserva.moneda, vta.moneda, reserva.ventaId]).toEqual(['USD', 'USD', vta.id]);
            }
        });

    test.each([['rectificación', 'rectifica'], ['boleto', 'boleto']])(
        'rectificación de la venta vs boleto (llega antes: %s)', async (_c, primero) => {
            const { ventaId, loteId } = await ventaDirecta('USD');
            const lock = retenerLock(bloquearVenta(ventaId));
            await lock.tomado;
            const rect = () => resultado(updateVenta(ventaId, { moneda: 'ARS', monto: 12000000 } as any));
            const boleto = () => resultado(saveFileMetadata({ filename: 'b.pdf', url: 'x', tipo: 'BOLETO', idLoteAsociado: loteId, ventaId } as any));
            const p1 = primero === 'rectifica' ? rect() : boleto();
            await esperarBloqueados(1);
            const p2 = primero === 'rectifica' ? boleto() : rect();
            await esperarBloqueados(2);
            lock.liberar();
            await lock.terminado;
            const [a, b] = [await p1, await p2];
            const [r, d] = primero === 'rectifica' ? [a, b] : [b, a];
            expect(d.ok).toBe(true); // el documento siempre se registra
            const venta = await prisma.venta.findUniqueOrThrow({ where: { id: ventaId } });
            if (primero === 'rectifica') {
                expect(r.ok).toBe(true);
                expect(venta.moneda).toBe('ARS');
            } else {
                expect(r).toMatchObject({ ok: false, error: { statusCode: 409 } });
                expect(venta.moneda).toBe('USD');
            }
        });
});

describe('revisión M3 y reporte por moneda', () => {
    // AI-071: un plan en otra moneda que la venta ya no es una causa de revisión (antes,
    // MONEDA_PLAN_NO_COINCIDE_CON_VENTA). Lo es que las versiones del plan difieran entre sí.
    test('plan en otra moneda que la venta: coherente, sin comparar contra el monto', async () => {
        const { ventaId } = await ventaDirecta('ARS');
        await createPlanPagoInicial(ventaId, planPayload(9000));
        await prisma.venta.update({ where: { id: ventaId }, data: { moneda: 'USD', monto: 120 } });
        const v = await prisma.venta.findUniqueOrThrow({ where: { id: ventaId } });
        expect(await evaluarBaseFinanciacion(prisma, ventaId, v.monto, v.moneda)).toMatchObject({ coherente: true, causa: null });
    });

    test('el reporte cuenta cada venta en su moneda pactada, con o sin plan', async () => {
        const ars = await ventaDirecta('ARS', 45600000);
        const usd = await ventaDirecta('USD', 9000);
        const hoy = fechaCorte();
        const enUsd = await getReporteVentas({ desde: hoy, hasta: hoy, moneda: 'USD' });
        expect(enUsd.tarjetas.iniciadas).toMatchObject({ cantidad: 1, monto: '9000.00' });
        expect(enUsd.filas.map((f) => [f.ventaId, f.moneda])).toEqual([[usd.ventaId, 'USD']]);
        const enArs = await getReporteVentas({ desde: hoy, hasta: hoy, moneda: 'ARS' });
        expect(enArs.tarjetas.iniciadas).toMatchObject({ cantidad: 1, monto: '45600000.00' });
        expect(enArs.filas.map((f) => [f.ventaId, f.moneda])).toEqual([[ars.ventaId, 'ARS']]);
    });
});

// ---------------------------------------------------------------- Migración (B3)
const MIGRACION = path.join(__dirname, '../../prisma/migrations/20261214120000_moneda_reserva_venta/migration.sql');

/** Sentencias del archivo, respetando los bloques $$ … $$ (el DO tiene ';' adentro). */
function sentencias(sql: string): string[] {
    const sinComentarios = sql.split('\n').filter((l) => !l.trim().startsWith('--')).join('\n');
    const out: string[] = [];
    let actual = '';
    let enDolar = false;
    for (let i = 0; i < sinComentarios.length; i++) {
        if (sinComentarios.startsWith('$$', i)) { enDolar = !enDolar; actual += '$$'; i++; continue; }
        const c = sinComentarios[i];
        if (c === ';' && !enDolar) { if (actual.trim()) out.push(actual.trim()); actual = ''; continue; }
        actual += c;
    }
    if (actual.trim()) out.push(actual.trim());
    return out;
}

async function volverAlEsquemaAnterior() {
    await prisma.$executeRawUnsafe('ALTER TABLE "Venta" DROP COLUMN IF EXISTS "moneda"');
    await prisma.$executeRawUnsafe('ALTER TABLE "Reserva" DROP COLUMN IF EXISTS "moneda"');
}
async function aplicarMigracion() {
    for (const s of sentencias(fs.readFileSync(MIGRACION, 'utf8'))) await prisma.$executeRawUnsafe(s);
}
async function restaurarEsquema() {
    await prisma.$executeRawUnsafe(`ALTER TABLE "Venta" ADD COLUMN IF NOT EXISTS "moneda" "Moneda" NOT NULL DEFAULT 'USD'`);
    await prisma.$executeRawUnsafe(`ALTER TABLE "Reserva" ADD COLUMN IF NOT EXISTS "moneda" "Moneda" NOT NULL DEFAULT 'USD'`);
}

describe('migración 20261214120000_moneda_reserva_venta', () => {
    afterEach(restaurarEsquema);

    test('backfill: plan ARS → ARS; sin plan → USD; reserva consumida → la de su venta; reserva libre → USD', async () => {
        const conPlan = await ventaDirecta('ARS');
        await createPlanPagoInicial(conPlan.ventaId, planPayload(9000));
        const sinPlan = await ventaDirecta('ARS'); // sin plan: el backfill no la puede inferir → USD
        const consumida = await reservaCon('ARS');
        const ventaReserva = await consumida.vender();
        await createPlanPagoInicial(ventaReserva.id, planPayload(10000));
        const libre = await reservaCon('ARS');

        await volverAlEsquemaAnterior();
        await aplicarMigracion();

        const moneda = async (tabla: 'Venta' | 'Reserva', id: number) =>
            (await prisma.$queryRawUnsafe<Array<{ moneda: string }>>(`SELECT "moneda"::text AS moneda FROM "${tabla}" WHERE "id" = $1`, id))[0].moneda;
        expect(await moneda('Venta', conPlan.ventaId)).toBe('ARS');
        expect(await moneda('Venta', sinPlan.ventaId)).toBe('USD');
        expect(await moneda('Venta', ventaReserva.id)).toBe('ARS');
        expect(await moneda('Reserva', consumida.reservaId)).toBe('ARS');
        expect(await moneda('Reserva', libre.reservaId)).toBe('USD');
        // Ningún importe cambió.
        const [{ monto }] = await prisma.$queryRawUnsafe<Array<{ monto: string }>>(`SELECT "monto"::text AS monto FROM "Venta" WHERE "id" = $1`, conPlan.ventaId);
        expect(monto).toBe('9000.00');
    });

    test('contradicción (planes de una venta en dos monedas): se detiene sin agregar columnas e informa la venta', async () => {
        const { ventaId } = await ventaDirecta('ARS');
        await createPlanPagoInicial(ventaId, planPayload(9000));
        const v1 = await prisma.planPago.findFirstOrThrow({ where: { ventaId } });
        await prisma.planPago.update({ where: { id: v1.id }, data: { esVigente: false, estadoPlan: 'REEMPLAZADO' } });
        await prisma.planPago.create({
            data: {
                ventaId, nombre: 'v2', estadoPlan: 'VIGENTE', tipoFinanciacion: 'CONTADO', moneda: 'USD', cantidadCuotas: 1,
                montoTotalPlanificado: 9000, montoFinanciado: 9000, fechaInicio: new Date(), version: 2, esVigente: true,
                origen: 'REFINANCIACION', motivo: 'dato inconsistente de prueba',
            },
        });

        await volverAlEsquemaAnterior();
        await expect(aplicarMigracion()).rejects.toThrow(new RegExp(`ids: ${ventaId}\\b`));
        const columnas = await prisma.$queryRawUnsafe<Array<{ n: bigint }>>(
            `SELECT count(*) AS n FROM information_schema.columns WHERE table_name IN ('Venta','Reserva') AND column_name = 'moneda'`);
        expect(Number(columnas[0].n)).toBe(0);
    });
});
