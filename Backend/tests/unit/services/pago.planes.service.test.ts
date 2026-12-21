// Alta y reemplazo de planes de pago (#399): service real, Prisma mockeado.
// Fija el protocolo: la transacción bloquea primero la venta, relee plan vigente y saldo con el lock
// tomado y rechaza con 409 (sin escribir) cuando la situación financiera cambió desde la lectura
// previa. Las carreras reales se prueban sobre PostgreSQL en tests/integration/pagos.concurrencia.int.test.ts.
const mockTx = {
    $queryRaw: jest.fn(),
    planPago: { findFirst: jest.fn(), findMany: jest.fn(), vigente: jest.fn(), updateMany: jest.fn(), create: jest.fn(), findUnique: jest.fn() },
    // groupBy: sumas por plan de la conservación del saldo entre versiones (evaluarBaseFinanciacion).
    cuotaPlanPago: { aggregate: jest.fn(), createMany: jest.fn(), findMany: jest.fn(), groupBy: jest.fn(async (): Promise<unknown[]> => []) },
    pagoRegistrado: { aggregate: jest.fn(), count: jest.fn(), groupBy: jest.fn(async () => []) },
    reserva: { findUnique: jest.fn() },
    correccionMontoVenta: { findMany: jest.fn() },
    venta: { update: jest.fn() },
};

jest.mock('../../../src/config/prisma', () => ({
    __esModule: true,
    default: {
        venta: { findUnique: jest.fn() },
        planPago: { findFirst: jest.fn(), findMany: jest.fn(), vigente: jest.fn() },
        reserva: { findUnique: jest.fn() },
        correccionMontoVenta: { findMany: jest.fn() },
        pagoRegistrado: { count: jest.fn(), aggregate: jest.fn(), groupBy: jest.fn(async () => []) },
        cuotaPlanPago: { aggregate: jest.fn(), groupBy: jest.fn(async () => []) },
        $transaction: jest.fn(async (cb: (tx: unknown) => unknown) => cb(mockTx)),
    },
}));

import prismaReal from '../../../src/config/prisma';
import { createPlanPagoInicial, reemplazarPlanPagoVigente } from '../../../src/services/pago.service';
import {
    MENSAJE_PLAN_REEMPLAZO_DESACTUALIZADO,
    MENSAJE_SALDO_REEMPLAZO_CAMBIO,
    MENSAJE_CORRECCION_CON_PAGOS,
} from '../../../src/services/pagoPlanReemplazo.service';
import { MENSAJE_MONTO_VENTA_CAMBIO } from '../../../src/services/pago.service';
import { MENSAJE_FINANCIACION_REQUIERE_REVISION, MENSAJE_VENTA_CANCELADA_SIN_PLANES } from '../../../src/services/pago.shared';

type Mock = jest.Mock;
const prisma = prismaReal as unknown as {
    venta: { findUnique: Mock };
    planPago: { findFirst: Mock; findMany: Mock; vigente: Mock };
    reserva: { findUnique: Mock };
    correccionMontoVenta: { findMany: Mock };
    pagoRegistrado: { count: Mock; aggregate: Mock };
    cuotaPlanPago: { aggregate: Mock };
    $transaction: Mock;
};

const sumas = (exigible: number, pagos: number) => ({
    cuotas: { _sum: { montoTotalExigible: exigible } },
    pagos: { _sum: { monto: pagos } },
});

let saldoEnTx = sumas(9000, 1000);
let vigenteEnTx: { id: number } | null;
/** Planes de la venta para `evaluarBaseFinanciacion` (venta de 9000 sin seña: v1 coherente). */
const PLANES_COHERENTES = [{ id: 7, version: 1, tipoFinanciacion: 'CUOTAS_FIJAS', montoAnticipo: 0, montoTotalPlanificado: 9000, moneda: 'ARS', origen: 'INICIAL', esVigente: true }];
let planesBase: unknown[];
/** M3 (#401): las cuotas de cada plan de la base suman su importe nominal (capital, sin recargos). */
const capitalPorPlan = async () =>
    (planesBase as Array<{ id: number; montoTotalPlanificado: number }>).map((p) => ({
        planPagoId: p.id, _sum: { montoOriginal: p.montoTotalPlanificado },
    }));

/**
 * El plan vigente se lee con `planVigenteUnico` (findMany sobre esVigente, take 2: con dos vigentes, M3).
 * `vigente` representa ese plan en el mock; el resto de findMany son los planes de la base de M3.
 */
function despacharFindMany(delegado: { findMany: Mock; vigente: Mock }, planesBase: () => unknown[]) {
    delegado.findMany.mockImplementation(async (args: { where?: { esVigente?: boolean } }) => {
        if (args?.where?.esVigente !== true) return planesBase();
        const plan = await delegado.vigente(args);
        return plan == null ? [] : Array.isArray(plan) ? plan : [plan];
    });
}

const cronograma = (montos: number[]) =>
    montos.map((montoOriginal, i) => ({
        numeroCuota: i + 1, tipoCuota: 'CUOTA', fechaVencimiento: `2030-0${i + 2}-01T00:00:00.000Z`, montoOriginal,
    }));

const reemplazo = (planVigenteEsperadoId = 7, montos = [4000, 4000]) =>
    reemplazarPlanPagoVigente(1, {
        nombre: 'Refinanciado', tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: montos.length,
        fechaInicio: '2030-01-01T00:00:00.000Z', cuotas: cronograma(montos), planVigenteEsperadoId,
        origen: 'REFINANCIACION', motivo: 'Refinanciación pedida por el comprador',
    } as any);

const sinEscrituras = () => {
    expect(mockTx.planPago.updateMany).not.toHaveBeenCalled();
    expect(mockTx.planPago.create).not.toHaveBeenCalled();
    expect(mockTx.cuotaPlanPago.createMany).not.toHaveBeenCalled();
    expect(mockTx.venta.update).not.toHaveBeenCalled();
};

beforeEach(() => {
    jest.clearAllMocks();
    prisma.venta.findUnique.mockResolvedValue({ id: 1, estado: 'INICIADA', estadoOperativo: 'OPERATIVO', monto: 9000, moneda: 'ARS', reservaConsumo: null });
    // Reemplazo: plan vigente (planVigenteUnico). Alta: existencia de un vigente (findFirst).
    prisma.planPago.vigente.mockResolvedValue({ id: 7, version: 1, moneda: 'ARS', nombre: 'Plan', estadoPlan: 'VIGENTE' });
    prisma.planPago.findFirst.mockResolvedValue({ id: 7 });
    planesBase = PLANES_COHERENTES;
    despacharFindMany(prisma.planPago, () => planesBase);
    (prisma.cuotaPlanPago as unknown as { groupBy: Mock }).groupBy.mockImplementation(capitalPorPlan);
    prisma.correccionMontoVenta.findMany.mockResolvedValue([]);
    prisma.reserva.findUnique.mockResolvedValue(null);
    prisma.pagoRegistrado.count.mockResolvedValue(1);
    // Lectura previa (fuera de la transacción): saldo real 8000.
    prisma.cuotaPlanPago.aggregate.mockResolvedValue(sumas(9000, 1000).cuotas);
    prisma.pagoRegistrado.aggregate.mockResolvedValue(sumas(9000, 1000).pagos);

    saldoEnTx = sumas(9000, 1000);
    vigenteEnTx = { id: 7 };
    mockTx.$queryRaw.mockResolvedValue([{ estado: 'INICIADA', estadoOperativo: 'OPERATIVO', monto: 9000, moneda: 'ARS' }]);
    mockTx.planPago.findFirst.mockImplementation(async () => vigenteEnTx);
    mockTx.planPago.vigente.mockImplementation(async () => vigenteEnTx);
    despacharFindMany(mockTx.planPago, () => planesBase);
    mockTx.cuotaPlanPago.groupBy.mockImplementation(capitalPorPlan);
    mockTx.correccionMontoVenta.findMany.mockResolvedValue([]);
    mockTx.pagoRegistrado.count.mockResolvedValue(1);
    mockTx.cuotaPlanPago.aggregate.mockImplementation(async () => saldoEnTx.cuotas);
    mockTx.pagoRegistrado.aggregate.mockImplementation(async (args: { where: { planPagoId?: number } }) =>
        args.where.planPagoId != null ? saldoEnTx.pagos : { _sum: { monto: 1000 } },
    );
    mockTx.planPago.updateMany.mockResolvedValue({ count: 1 });
    mockTx.planPago.create.mockResolvedValue({ id: 8 });
    mockTx.planPago.findUnique.mockResolvedValue({ id: 8, version: 2, montoTotalPlanificado: 8000, montoFinanciado: 8000, montoAnticipo: 0 });
    mockTx.cuotaPlanPago.createMany.mockResolvedValue({ count: 2 });
    const cuotaNueva = (numeroCuota: number) => ({
        numeroCuota, fechaVencimiento: new Date('2030-02-01T00:00:00.000Z'),
        montoOriginal: 4000, montoRecargoManual: 0, montoTotalExigible: 4000, montoPagado: 0, saldoPendiente: 4000,
    });
    mockTx.cuotaPlanPago.findMany.mockResolvedValue([cuotaNueva(1), cuotaNueva(2)]);
    mockTx.reserva.findUnique.mockResolvedValue(null);
    mockTx.venta.update.mockResolvedValue({});
});

describe('reemplazarPlanPagoVigente (#399)', () => {
    test('bloquea la venta antes de releer el plan y reemplazarlo; crea la versión siguiente', async () => {
        const r = await reemplazo();

        const [sql] = mockTx.$queryRaw.mock.calls[0];
        expect((sql as TemplateStringsArray).join('?')).toMatch(/FROM "Venta" WHERE "id" = \? FOR NO KEY UPDATE/);
        expect(mockTx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(mockTx.planPago.vigente.mock.invocationCallOrder[0]);
        expect(mockTx.planPago.vigente.mock.invocationCallOrder[0]).toBeLessThan(mockTx.planPago.updateMany.mock.invocationCallOrder[0]);
        expect(mockTx.planPago.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 7, esVigente: true } }));
        expect(mockTx.planPago.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                version: 2, montoTotalPlanificado: 8000, esVigente: true,
                origen: 'REFINANCIACION', motivo: 'Refinanciación pedida por el comprador',
            }),
        });
        expect(r.saldoPendienteRealUsado).toBe(8000);
    });

    // AI-063: con pagos en la venta (decidido con el lock tomado) la versión nueva solo puede ser una
    // refinanciación; la etiqueta no cambia el importe.
    test('CORRECCION con pagos registrados en la venta → 409 sin escrituras', async () => {
        const r = reemplazarPlanPagoVigente(1, {
            nombre: 'Corregido', tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: 2, fechaInicio: '2030-01-01T00:00:00.000Z',
            cuotas: cronograma([4000, 4000]), planVigenteEsperadoId: 7, origen: 'CORRECCION', motivo: 'Cuotas mal cargadas',
        } as any);

        await expect(r).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_CORRECCION_CON_PAGOS });
        expect(mockTx.pagoRegistrado.count).toHaveBeenCalledWith({ where: { ventaId: 1 } });
        sinEscrituras();
    });

    test('sin motivo (llamada interna sin pasar por Zod) → 400 sin crear la versión', async () => {
        const r = reemplazarPlanPagoVigente(1, {
            nombre: 'Refinanciado', tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: 2, fechaInicio: '2030-01-01T00:00:00.000Z',
            cuotas: cronograma([4000, 4000]), planVigenteEsperadoId: 7, origen: 'REFINANCIACION', motivo: '   ',
        } as any);

        await expect(r).rejects.toMatchObject({ statusCode: 400 });
        expect(mockTx.planPago.create).not.toHaveBeenCalled();
    });

    test('solicitud preparada sobre otro plan → 409 sin abrir la transacción', async () => {
        await expect(reemplazo(6)).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_PLAN_REEMPLAZO_DESACTUALIZADO });
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    test('otro reemplazo confirmó mientras esperaba el lock → 409 sin escrituras', async () => {
        vigenteEnTx = { id: 8 };

        await expect(reemplazo()).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_PLAN_REEMPLAZO_DESACTUALIZADO });
        sinEscrituras();
    });

    test('un pago confirmó mientras esperaba el lock (saldo 7500) → 409 sin escrituras', async () => {
        saldoEnTx = sumas(9000, 1500);

        await expect(reemplazo()).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_SALDO_REEMPLAZO_CAMBIO });
        sinEscrituras();
    });

    test('venta cancelada → 409 sin abrir la transacción', async () => {
        prisma.venta.findUnique.mockResolvedValue({ id: 1, estado: 'CANCELADA', estadoOperativo: 'OPERATIVO' });

        await expect(reemplazo()).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_VENTA_CANCELADA_SIN_PLANES });
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    test('venta cancelada mientras esperaba el lock → 409 sin escrituras', async () => {
        mockTx.$queryRaw.mockResolvedValue([{ estado: 'CANCELADA', estadoOperativo: 'OPERATIVO', monto: 9000, moneda: 'ARS' }]);

        await expect(reemplazo()).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_VENTA_CANCELADA_SIN_PLANES });
        sinEscrituras();
    });

    test('una violación de unicidad de la base se informa como conflicto claro', async () => {
        mockTx.planPago.create.mockRejectedValue(Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }));

        await expect(reemplazo()).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_PLAN_REEMPLAZO_DESACTUALIZADO });
    });

    // AI-063: la base de la financiación se vuelve a evaluar con la venta bloqueada (la corrección sin
    // pagos se prueba sobre PostgreSQL en finanzas.coherencia.int.test.ts).
    test('base de la financiación incoherente al tomar el lock → 409 "requiere revisión" sin escrituras', async () => {
        // Antes del lock la venta no tenía seña; con el lock tomado, el plan v1 (9000) + seña (1000) ≠ monto (9000).
        mockTx.reserva.findUnique.mockResolvedValue({ sena: 1000, monedaSena: 'ARS' });

        await expect(reemplazo()).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_FINANCIACION_REQUIERE_REVISION });
        sinEscrituras();
    });

    test('venta dada de baja mientras esperaba el lock → 409 sin escrituras', async () => {
        mockTx.$queryRaw.mockResolvedValue([{ estado: 'INICIADA', estadoOperativo: 'ELIMINADO', monto: 9000, moneda: 'ARS' }]);

        await expect(reemplazo()).rejects.toMatchObject({ statusCode: 409, message: 'La venta está eliminada' });
        sinEscrituras();
    });

    // Revisión de #434: con más de un plan vigente no se elige cuál reemplazar.
    test('más de un plan vigente en la lectura previa → 409 M3 sin abrir la transacción', async () => {
        prisma.planPago.vigente.mockResolvedValue([{ id: 7, version: 1, moneda: 'ARS' }, { id: 8, version: 2, moneda: 'ARS' }]);

        await expect(reemplazo()).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_FINANCIACION_REQUIERE_REVISION, causa: 'MULTIPLES_PLANES_VIGENTES' });
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    test('un segundo plan vigente al tomar el lock → 409 M3 sin escrituras', async () => {
        vigenteEnTx = [{ id: 7 }, { id: 8 }] as any;

        await expect(reemplazo()).rejects.toMatchObject({ statusCode: 409, causa: 'MULTIPLES_PLANES_VIGENTES' });
        sinEscrituras();
    });
});

describe('createPlanPagoInicial (#399)', () => {
    const alta = () =>
        createPlanPagoInicial(1, {
            nombre: 'Plan', tipoFinanciacion: 'CUOTAS_FIJAS', moneda: 'ARS', cantidadCuotas: 1, montoTotalPlanificado: 9000,
            fechaInicio: '2030-01-01T00:00:00.000Z', cuotas: cronograma([9000]),
        });

    beforeEach(() => {
        prisma.planPago.findFirst.mockResolvedValue(null);
        vigenteEnTx = null;
        planesBase = []; // venta sin planes
        mockTx.planPago.create.mockResolvedValue({ id: 7 });
    });

    test('bloquea la venta y verifica bajo el lock que no haya plan vigente antes de crearlo', async () => {
        await alta();

        expect((mockTx.$queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?')).toMatch(/"Venta".*FOR NO KEY UPDATE/);
        expect(mockTx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(mockTx.planPago.findFirst.mock.invocationCallOrder[0]);
        expect(mockTx.planPago.findFirst.mock.invocationCallOrder[0]).toBeLessThan(mockTx.planPago.create.mock.invocationCallOrder[0]);
        expect(mockTx.planPago.create).toHaveBeenCalledWith({ data: expect.objectContaining({ version: 1, montoTotalPlanificado: 9000, origen: 'INICIAL' }) });
    });

    test('otra alta confirmó mientras esperaba el lock → 409 sin crear el plan', async () => {
        vigenteEnTx = { id: 7 };

        await expect(alta()).rejects.toMatchObject({ statusCode: 409, message: 'La venta ya tiene un plan de pago vigente' });
        expect(mockTx.planPago.create).not.toHaveBeenCalled();
    });

    test('venta cancelada → 409 sin abrir la transacción', async () => {
        prisma.venta.findUnique.mockResolvedValue({ id: 1, estado: 'CANCELADA', estadoOperativo: 'OPERATIVO', monto: 9000, moneda: 'ARS', reservaConsumo: null });

        await expect(alta()).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_VENTA_CANCELADA_SIN_PLANES });
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    test('venta cancelada mientras esperaba el lock → 409 sin crear el plan', async () => {
        mockTx.$queryRaw.mockResolvedValue([{ estado: 'CANCELADA', estadoOperativo: 'OPERATIVO', monto: 9000, moneda: 'ARS' }]);

        await expect(alta()).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_VENTA_CANCELADA_SIN_PLANES });
        expect(mockTx.planPago.create).not.toHaveBeenCalled();
    });

    test('una violación de unicidad de la base se informa como conflicto claro', async () => {
        mockTx.planPago.create.mockRejectedValue(Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }));

        await expect(alta()).rejects.toMatchObject({ statusCode: 409, message: 'La venta ya tiene un plan de pago vigente' });
    });

    test('sin plan vigente pero con una cadena sin versión 1 → 409 M3 sin crear la versión faltante', async () => {
        planesBase = [{ id: 8, version: 2, tipoFinanciacion: 'CUOTAS_FIJAS', montoAnticipo: 0, montoTotalPlanificado: 9000, moneda: 'ARS', origen: 'REFINANCIACION', esVigente: false }];

        await expect(alta()).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_FINANCIACION_REQUIERE_REVISION, causa: 'CADENA_FINANCIACION_INCOMPLETA' });
        expect(mockTx.planPago.create).not.toHaveBeenCalled();
    });

    test('el monto de la venta cambió mientras esperaba el lock → 409 sin crear el plan', async () => {
        mockTx.$queryRaw.mockResolvedValue([{ estado: 'INICIADA', estadoOperativo: 'OPERATIVO', monto: 9500, moneda: 'ARS' }]);

        await expect(alta()).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_MONTO_VENTA_CAMBIO });
        expect(mockTx.planPago.create).not.toHaveBeenCalled();
    });
});
