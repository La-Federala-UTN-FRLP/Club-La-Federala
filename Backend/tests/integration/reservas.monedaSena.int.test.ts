// AI-080 (#447) — la seña tiene moneda propia, que puede diferir de la pactada. PostgreSQL y services
// reales, sin conversiones:
// - por defecto es la moneda de la reserva; la venta hereda la de la reserva, no la de la seña;
// - solo se descuenta del monto si la seña, la venta y el plan están en la misma moneda;
// - si no, el plan no se controla contra el monto y la financiación no queda en revisión;
// - la corrección de monto rehace el plan sin restarla (senaConsiderada = 0);
// - con la reserva consumida no se modifica;
// - migración 20261220120000: las reservas existentes quedan con monedaSena = moneda.
import fs from 'fs';
import path from 'path';
import { Prisma } from '../../src/generated/prisma';
import { createVenta, getVentaById } from '../../src/services/venta.service';
import { createReserva, getAllReservas, getReservaById, updateReserva } from '../../src/services/reserva.service';
import { createPlanPagoInicial, getPagosContextByVentaId, registrarPagoEnVenta } from '../../src/services/pago.service';
import { evaluarBaseFinanciacion } from '../../src/services/pago.shared';
import { reemplazarPlanPagoVigente } from '../../src/services/pagoPlanReemplazo.service';
import { corregirMontoVenta } from '../../src/services/pagoCorreccionMonto.service';
import { crearLote, crearPersona, prisma, resetDb } from './support/db';

type M = 'ARS' | 'USD';
const ADMIN = { role: 'ADMINISTRADOR' } as const;
const DIA = 86_400_000;
let n = 0;
const sig = () => ++n;

async function reservar(datos: { moneda?: M; monedaSena?: M; sena?: number; monto?: number } = {}) {
    const { monto = 10000, ...resto } = datos;
    const lote = await crearLote();
    const cliente = await crearPersona();
    const reserva = await createReserva({
        fechaReserva: new Date().toISOString(), loteId: lote.id, clienteId: cliente.id, numero: `SR-${sig()}`,
        fechaFinReserva: new Date(Date.now() + 15 * DIA).toISOString(), ofertaInicial: monto, ...resto,
    } as any, ADMIN);
    const vender = async () => (await createVenta({
        loteId: lote.id, compradorId: cliente.id, numero: `SV-${sig()}`, fechaVenta: new Date().toISOString(),
        monto, tipoPago: 'CUOTAS',
    } as any)).id as number;
    return { id: reserva.id as number, reserva, vender };
}

/** Venta en USD por 10.000 con la seña indicada. */
const ventaUsd = async (sena: number, monedaSena: M) => (await reservar({ moneda: 'USD', sena, monedaSena })).vender();

const cuotas = (montos: number[]) => montos.map((m, i) => ({
    numeroCuota: i + 1, tipoCuota: 'CUOTA', montoOriginal: m,
    fechaVencimiento: new Date(Date.now() + (i + 1) * 30 * DIA).toISOString(),
}));
const planPayload = (montos: number[], moneda?: M) => ({
    nombre: 'Plan', tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: montos.length,
    montoTotalPlanificado: montos.reduce((a, b) => a + b, 0), fechaInicio: new Date().toISOString(),
    ...(moneda ? { moneda } : {}), cuotas: cuotas(montos),
}) as any;
const correccion = (planId: number, montoEsperado: number, montoNuevo: number, montos = [montoNuevo]) => ({
    nombre: 'Plan corregido', tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: montos.length, fechaInicio: new Date().toISOString(),
    cuotas: cuotas(montos), montoEsperado, montoNuevo, planVigenteEsperadoId: planId, motivo: 'Monto mal cargado',
}) as any;

const base = async (ventaId: number) => {
    const v = await prisma.venta.findUniqueOrThrow({ where: { id: ventaId } });
    return evaluarBaseFinanciacion(prisma, ventaId, v.monto, v.moneda);
};
const vigente = (ventaId: number) => prisma.planPago.findFirstOrThrow({ where: { ventaId, esVigente: true } });

beforeEach(async () => {
    await resetDb();
});

afterAll(async () => {
    await prisma.$disconnect();
});

describe('alta y edición de la reserva', () => {
    test.each<[M | undefined, M]>([[undefined, 'USD'], ['ARS', 'ARS']])(
        'reserva en %s sin monedaSena: queda la moneda de la reserva (%s)', async (moneda, esperada) => {
            const { reserva } = await reservar({ moneda, sena: 500 });
            expect([reserva.moneda, reserva.monedaSena]).toEqual([esperada, esperada]);
        });

    test('oferta en USD y seña en ARS: se guarda y la devuelven el detalle y el listado', async () => {
        const { id } = await reservar({ moneda: 'USD', sena: 1500000, monedaSena: 'ARS' });
        const detalle = await getReservaById(id, ADMIN);
        const [fila] = (await getAllReservas({}, ADMIN)).reservas;
        for (const r of [detalle, fila]) {
            expect([r.moneda, r.monedaSena, r.sena.toFixed(2)]).toEqual(['USD', 'ARS', '1500000.00']);
        }
    });

    test('cambiar la moneda de la oferta no cambia la de la seña, salvo que venga en el pedido', async () => {
        const sola = await reservar({ moneda: 'USD' });
        const r1 = await updateReserva(sola.id, { moneda: 'ARS', ofertaInicial: 9000000 }, ADMIN);
        expect([r1.moneda, r1.monedaSena]).toEqual(['ARS', 'USD']);

        const ambas = await reservar({ moneda: 'USD' });
        const r2 = await updateReserva(ambas.id, { moneda: 'ARS', ofertaInicial: 9000000, monedaSena: 'ARS' }, ADMIN);
        expect([r2.moneda, r2.monedaSena]).toEqual(['ARS', 'ARS']);
    });

    test('la moneda de la seña se corrige sin tocar la oferta, también con la seña ya cargada', async () => {
        const { id } = await reservar({ moneda: 'USD', sena: 1500000 });
        const r = await updateReserva(id, { monedaSena: 'ARS' }, ADMIN);
        expect([r.moneda, r.monedaSena, new Prisma.Decimal(r.sena!).toFixed(2)]).toEqual(['USD', 'ARS', '1500000.00']);
    });

    // La protección vigente (AI-063) ya rige desde que la venta consume la reserva, aunque no tenga plan.
    test.each([['sin plan', 0], ['con plan', 1], ['con plan y un pago', 2]] as const)(
        'reserva consumida por una venta %s: cambiar monedaSena → 409; reenviar la misma no es un cambio', async (_c, pasos) => {
            const { id, vender } = await reservar({ moneda: 'USD', sena: 1000 });
            const ventaId = await vender();
            if (pasos >= 1) await createPlanPagoInicial(ventaId, planPayload([9000]));
            if (pasos >= 2) {
                const ctx: any = await getPagosContextByVentaId(ventaId);
                await registrarPagoEnVenta(ventaId, { cuotaId: ctx.cuotas[0].id, fechaPago: new Date().toISOString(), monto: 100, medioPago: 'EFECTIVO' });
            }
            await expect(updateReserva(id, { monedaSena: 'ARS' }, ADMIN)).rejects.toMatchObject({ status: 409, campos: ['monedaSena'] });
            await updateReserva(id, { monedaSena: 'USD', numero: 'SR-EDITADA' }, ADMIN);
            const r = await prisma.reserva.findUniqueOrThrow({ where: { id } });
            expect([r.monedaSena, r.numero]).toEqual(['USD', 'SR-EDITADA']);
        });
});

describe('venta y plan inicial', () => {
    test('la venta hereda la moneda de la reserva y expone la seña con la suya', async () => {
        const ventaId = await ventaUsd(1500000, 'ARS');
        const v: any = await getVentaById(ventaId);
        expect(v.moneda).toBe('USD');
        expect([v.reservaConsumo.sena.toFixed(2), v.reservaConsumo.monedaSena]).toEqual(['1500000.00', 'ARS']);
    });

    test('venta, seña y plan en USD: el total se controla contra monto − seña', async () => {
        const ventaId = await ventaUsd(1000, 'USD');
        await expect(createPlanPagoInicial(ventaId, planPayload([10000]))).rejects.toMatchObject({ statusCode: 400 });
        await createPlanPagoInicial(ventaId, planPayload([4500, 4500]));
        expect(await base(ventaId)).toMatchObject({ coherente: true, senaConsiderada: 1000 });
        const ctx: any = await getPagosContextByVentaId(ventaId);
        expect(ctx.planificacion).toMatchObject({ saldoAPlanificar: 9000, montoSenaReserva: 1000, monedaSenaReserva: 'USD' });
        expect(ctx.resumen).toMatchObject({ montoTotalPagado: 1000, saldoPendienteTotal: 9000 });
    });

    // La seña en ARS supera numéricamente el monto en USD: tampoco es un error (no son comparables).
    test('seña en ARS y plan en USD: se crea sin control contra el monto y no queda en revisión', async () => {
        const ventaId = await ventaUsd(1500000, 'ARS');
        const antes: any = await getPagosContextByVentaId(ventaId);
        expect(antes.planificacion).toMatchObject({ saldoAPlanificar: null, montoSenaReserva: 1500000, monedaSenaReserva: 'ARS' });
        expect(antes.resumen).toMatchObject({ montoTotalPagado: 0, saldoPendienteTotal: 10000 });

        await createPlanPagoInicial(ventaId, planPayload([4300, 4300]));
        expect(await base(ventaId)).toMatchObject({ coherente: true, causa: null, senaConsiderada: 0 });
        const ctx: any = await getPagosContextByVentaId(ventaId);
        expect(ctx.planificacion.requiereRevision).toBe(false);
        expect(ctx.resumen).toMatchObject({ montoTotalPagado: 0, saldoPendienteTotal: 8600, montoTotalPlanificado: 8600 });
        const sena = ctx.pagos.find((p: any) => p.esPagoPrevioReserva);
        expect([sena.monto, sena.moneda]).toEqual([1500000, 'ARS']);
        // Las escrituras financieras siguen habilitadas.
        await registrarPagoEnVenta(ventaId, { cuotaId: ctx.cuotas[0].id, fechaPago: new Date().toISOString(), monto: 300, medioPago: 'EFECTIVO' });
        const pagado: any = await getPagosContextByVentaId(ventaId);
        expect(pagado.resumen).toMatchObject({ montoTotalPagado: 300, saldoPendienteTotal: 8300 });
    });

    // La seña y el plan comparten moneda, pero la venta no: la seña no cuenta para el plan.
    test('seña en ARS y plan en ARS de una venta en USD (#430): sin control y sin sumar la seña', async () => {
        const ventaId = await ventaUsd(1500000, 'ARS');
        await createPlanPagoInicial(ventaId, planPayload([6000000, 6000000], 'ARS'));
        expect(await base(ventaId)).toMatchObject({ coherente: true, causa: null });
        const ctx: any = await getPagosContextByVentaId(ventaId);
        expect(ctx.resumen).toMatchObject({ montoTotalPagado: 0, saldoPendienteTotal: 12000000 });
    });
});

describe('versiones del plan con la seña en otra moneda', () => {
    test('corrección de monto: rehace el plan por el monto nuevo, senaConsiderada 0, y la cadena no marca revisión', async () => {
        const ventaId = await ventaUsd(1500000, 'ARS');
        await createPlanPagoInicial(ventaId, planPayload([8600]));
        expect(((await getPagosContextByVentaId(ventaId)) as any).planificacion.correccionMonto.habilitada).toBe(true);

        // El plan se rehace por el monto, sin restar la seña: un cronograma por otro total no se acepta.
        await expect(corregirMontoVenta(ventaId, correccion((await vigente(ventaId)).id, 10000, 11000, [8600]))).rejects.toMatchObject({ statusCode: 409 });
        const r = await corregirMontoVenta(ventaId, correccion((await vigente(ventaId)).id, 10000, 11000));
        expect(r.correccion).toMatchObject({ senaConsiderada: 0, capitalAnterior: 8600, capitalNuevo: 11000, moneda: 'USD' });
        await corregirMontoVenta(ventaId, correccion((await vigente(ventaId)).id, 11000, 12000));

        const registros = await prisma.correccionMontoVenta.findMany({ where: { ventaId }, orderBy: { versionNueva: 'asc' } });
        expect(registros.map((c) => [c.montoAnterior.toNumber(), c.montoNuevo.toNumber(), c.senaConsiderada.toNumber()]))
            .toEqual([[10000, 11000, 0], [11000, 12000, 0]]);
        expect(await base(ventaId)).toMatchObject({ coherente: true, causa: null });
    });

    test('la cadena de correcciones sigue detectando un monto que no encadena o un plan que no es el de la corrección', async () => {
        const ventaId = await ventaUsd(1500000, 'ARS');
        await createPlanPagoInicial(ventaId, planPayload([8600]));
        await corregirMontoVenta(ventaId, correccion((await vigente(ventaId)).id, 10000, 11000));

        await prisma.venta.update({ where: { id: ventaId }, data: { monto: 11500 } });
        expect((await base(ventaId)).causa).toBe('CORRECCION_MONTO_INCONSISTENTE');
        await prisma.venta.update({ where: { id: ventaId }, data: { monto: 11000 } });
        await prisma.planPago.update({ where: { id: (await vigente(ventaId)).id }, data: { montoTotalPlanificado: 10999 } });
        expect((await base(ventaId)).causa).toBe('CORRECCION_MONTO_INCONSISTENTE');
    });

    test('el saldo refinanciado entre versiones se sigue comparando', async () => {
        const ventaId = await ventaUsd(1500000, 'ARS');
        await createPlanPagoInicial(ventaId, planPayload([8600]));
        await reemplazarPlanPagoVigente(ventaId, {
            nombre: 'Plan v2', tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: 2, fechaInicio: new Date().toISOString(),
            cuotas: cuotas([4300, 4300]), planVigenteEsperadoId: (await vigente(ventaId)).id, origen: 'CORRECCION', motivo: 'Dos cuotas',
        } as any);
        expect((await base(ventaId)).coherente).toBe(true);
        await prisma.planPago.updateMany({ where: { ventaId, version: 2 }, data: { montoTotalPlanificado: 8700 } });
        expect((await base(ventaId)).causa).toBe('REEMPLAZO_NO_CONSERVA_SALDO');
    });
});

describe('migración 20261220120000_moneda_sena_reserva', () => {
    const MIGRACION = path.join(__dirname, '../../prisma/migrations/20261220120000_moneda_sena_reserva/migration.sql');

    test('backfill: cada reserva existente queda con monedaSena = moneda; la columna es obligatoria y sin DEFAULT', async () => {
        const usd = await reservar({ moneda: 'USD', sena: 1000 });
        const ars = await reservar({ moneda: 'ARS', sena: 500000 });
        const sinSena = await reservar({ moneda: 'ARS' });
        const consumida = await reservar({ moneda: 'ARS', sena: 1 });
        await consumida.vender();
        const importes = () => prisma.$queryRawUnsafe(`SELECT "id", "sena", "ofertaInicial", "moneda"::text FROM "Reserva" ORDER BY "id"`);
        const antes = await importes();

        await prisma.$executeRawUnsafe('ALTER TABLE "Reserva" DROP COLUMN "monedaSena"');
        const sentencias = fs.readFileSync(MIGRACION, 'utf8').split('\n').filter((l) => !l.trim().startsWith('--')).join('\n')
            .split(';').map((s) => s.trim()).filter(Boolean);
        for (const s of sentencias) await prisma.$executeRawUnsafe(s);

        const filas = await prisma.$queryRawUnsafe<Array<{ id: number; monedaSena: string }>>(
            `SELECT "id", "monedaSena"::text AS "monedaSena" FROM "Reserva" ORDER BY "id"`);
        expect(filas).toEqual([
            { id: usd.id, monedaSena: 'USD' }, { id: ars.id, monedaSena: 'ARS' },
            { id: sinSena.id, monedaSena: 'ARS' }, { id: consumida.id, monedaSena: 'ARS' },
        ]);
        expect(await importes()).toEqual(antes);
        expect(await prisma.$queryRawUnsafe(
            `SELECT is_nullable, column_default FROM information_schema.columns WHERE table_name = 'Reserva' AND column_name = 'monedaSena'`,
        )).toEqual([{ is_nullable: 'NO', column_default: null }]);
    });
});
