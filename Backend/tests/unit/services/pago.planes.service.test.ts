// Alta y reemplazo de planes de pago (#399): service real, Prisma mockeado.
// Fija el protocolo: la transacción bloquea primero la venta, relee plan vigente y saldo con el lock
// tomado y rechaza con 409 (sin escribir) cuando la situación financiera cambió desde la lectura
// previa. Las carreras reales se prueban sobre PostgreSQL en tests/integration/pagos.concurrencia.int.test.ts.
const mockTx = {
    $queryRaw: jest.fn(),
    planPago: { findFirst: jest.fn(), updateMany: jest.fn(), create: jest.fn(), findUnique: jest.fn() },
    cuotaPlanPago: { aggregate: jest.fn(), createMany: jest.fn(), findMany: jest.fn() },
    pagoRegistrado: { aggregate: jest.fn() },
    reserva: { findUnique: jest.fn() },
    venta: { update: jest.fn() },
};

jest.mock('../../../src/config/prisma', () => ({
    __esModule: true,
    default: {
        venta: { findUnique: jest.fn() },
        planPago: { findFirst: jest.fn() },
        pagoRegistrado: { count: jest.fn(), aggregate: jest.fn() },
        cuotaPlanPago: { aggregate: jest.fn() },
        $transaction: jest.fn(async (cb: (tx: unknown) => unknown) => cb(mockTx)),
    },
}));

import prismaReal from '../../../src/config/prisma';
import { createPlanPagoInicial, reemplazarPlanPagoVigente } from '../../../src/services/pago.service';
import {
    MENSAJE_PLAN_REEMPLAZO_DESACTUALIZADO,
    MENSAJE_SALDO_REEMPLAZO_CAMBIO,
} from '../../../src/services/pagoPlanReemplazo.service';
import { MENSAJE_MONTO_VENTA_CAMBIO } from '../../../src/services/pago.service';
import { MENSAJE_VENTA_CANCELADA_SIN_PLANES } from '../../../src/services/pago.shared';

type Mock = jest.Mock;
const prisma = prismaReal as unknown as {
    venta: { findUnique: Mock };
    planPago: { findFirst: Mock };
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

const cronograma = (montos: number[]) =>
    montos.map((montoOriginal, i) => ({
        numeroCuota: i + 1, tipoCuota: 'CUOTA', fechaVencimiento: `2030-0${i + 2}-01T00:00:00.000Z`, montoOriginal,
    }));

const reemplazo = (planVigenteEsperadoId = 7, montos = [4000, 4000]) =>
    reemplazarPlanPagoVigente(1, {
        nombre: 'Refinanciado', tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: montos.length,
        fechaInicio: '2030-01-01T00:00:00.000Z', cuotas: cronograma(montos), planVigenteEsperadoId,
    } as any);

const sinEscrituras = () => {
    expect(mockTx.planPago.updateMany).not.toHaveBeenCalled();
    expect(mockTx.planPago.create).not.toHaveBeenCalled();
    expect(mockTx.cuotaPlanPago.createMany).not.toHaveBeenCalled();
    expect(mockTx.venta.update).not.toHaveBeenCalled();
};

beforeEach(() => {
    jest.clearAllMocks();
    prisma.venta.findUnique.mockResolvedValue({ id: 1, estado: 'INICIADA', estadoOperativo: 'OPERATIVO', monto: 9000, reservaConsumo: null });
    prisma.planPago.findFirst.mockResolvedValue({ id: 7, version: 1, moneda: 'ARS', nombre: 'Plan', estadoPlan: 'VIGENTE' });
    prisma.pagoRegistrado.count.mockResolvedValue(1);
    // Lectura previa (fuera de la transacción): saldo real 8000.
    prisma.cuotaPlanPago.aggregate.mockResolvedValue(sumas(9000, 1000).cuotas);
    prisma.pagoRegistrado.aggregate.mockResolvedValue(sumas(9000, 1000).pagos);

    saldoEnTx = sumas(9000, 1000);
    vigenteEnTx = { id: 7 };
    mockTx.$queryRaw.mockResolvedValue([{ estado: 'INICIADA', estadoOperativo: 'OPERATIVO', monto: 9000 }]);
    mockTx.planPago.findFirst.mockImplementation(async () => vigenteEnTx);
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
        expect(mockTx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(mockTx.planPago.findFirst.mock.invocationCallOrder[0]);
        expect(mockTx.planPago.findFirst.mock.invocationCallOrder[0]).toBeLessThan(mockTx.planPago.updateMany.mock.invocationCallOrder[0]);
        expect(mockTx.planPago.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 7, esVigente: true } }));
        expect(mockTx.planPago.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ version: 2, montoTotalPlanificado: 8000, esVigente: true }),
        });
        expect(r.saldoPendienteRealUsado).toBe(8000);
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
        mockTx.$queryRaw.mockResolvedValue([{ estado: 'CANCELADA', estadoOperativo: 'OPERATIVO', monto: 9000 }]);

        await expect(reemplazo()).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_VENTA_CANCELADA_SIN_PLANES });
        sinEscrituras();
    });

    test('una violación de unicidad de la base se informa como conflicto claro', async () => {
        mockTx.planPago.create.mockRejectedValue(Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }));

        await expect(reemplazo()).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_PLAN_REEMPLAZO_DESACTUALIZADO });
    });

    test('venta dada de baja mientras esperaba el lock → 409 sin escrituras', async () => {
        mockTx.$queryRaw.mockResolvedValue([{ estado: 'INICIADA', estadoOperativo: 'ELIMINADO', monto: 9000 }]);

        await expect(reemplazo()).rejects.toMatchObject({ statusCode: 409, message: 'La venta está eliminada' });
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
        mockTx.planPago.create.mockResolvedValue({ id: 7 });
    });

    test('bloquea la venta y verifica bajo el lock que no haya plan vigente antes de crearlo', async () => {
        await alta();

        expect((mockTx.$queryRaw.mock.calls[0][0] as TemplateStringsArray).join('?')).toMatch(/"Venta".*FOR NO KEY UPDATE/);
        expect(mockTx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(mockTx.planPago.findFirst.mock.invocationCallOrder[0]);
        expect(mockTx.planPago.findFirst.mock.invocationCallOrder[0]).toBeLessThan(mockTx.planPago.create.mock.invocationCallOrder[0]);
        expect(mockTx.planPago.create).toHaveBeenCalledWith({ data: expect.objectContaining({ version: 1, montoTotalPlanificado: 9000 }) });
    });

    test('otra alta confirmó mientras esperaba el lock → 409 sin crear el plan', async () => {
        vigenteEnTx = { id: 7 };

        await expect(alta()).rejects.toMatchObject({ statusCode: 409, message: 'La venta ya tiene un plan de pago vigente' });
        expect(mockTx.planPago.create).not.toHaveBeenCalled();
    });

    test('venta cancelada → 409 sin abrir la transacción', async () => {
        prisma.venta.findUnique.mockResolvedValue({ id: 1, estado: 'CANCELADA', estadoOperativo: 'OPERATIVO', monto: 9000, reservaConsumo: null });

        await expect(alta()).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_VENTA_CANCELADA_SIN_PLANES });
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    test('venta cancelada mientras esperaba el lock → 409 sin crear el plan', async () => {
        mockTx.$queryRaw.mockResolvedValue([{ estado: 'CANCELADA', estadoOperativo: 'OPERATIVO', monto: 9000 }]);

        await expect(alta()).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_VENTA_CANCELADA_SIN_PLANES });
        expect(mockTx.planPago.create).not.toHaveBeenCalled();
    });

    test('una violación de unicidad de la base se informa como conflicto claro', async () => {
        mockTx.planPago.create.mockRejectedValue(Object.assign(new Error('Unique constraint failed'), { code: 'P2002' }));

        await expect(alta()).rejects.toMatchObject({ statusCode: 409, message: 'La venta ya tiene un plan de pago vigente' });
    });

    test('el monto de la venta cambió mientras esperaba el lock → 409 sin crear el plan', async () => {
        mockTx.$queryRaw.mockResolvedValue([{ estado: 'INICIADA', estadoOperativo: 'OPERATIVO', monto: 9500 }]);

        await expect(alta()).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_MONTO_VENTA_CAMBIO });
        expect(mockTx.planPago.create).not.toHaveBeenCalled();
    });
});
