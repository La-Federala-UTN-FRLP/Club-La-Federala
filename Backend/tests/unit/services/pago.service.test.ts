// registrarPagoEnVenta y aplicarRecargoManualEnVenta (service real, Prisma mockeado).
// - Bug QA 22 y #399: la transacción bloquea primero la venta (SELECT … FOR NO KEY UPDATE, punto de
//   serialización financiero) y relee con el lock tomado el plan vigente y la cuota. Los montos se
//   calculan sobre esa relectura, no sobre la lectura previa.
// - PAG-28: una venta CANCELADA no admite pagos ni recargos (409). El estado de la venta se relee
//   con lock dentro de la transacción, para cubrir una cancelación que confirma en el medio.
// - #399: si el plan se reemplazó después de la validación previa, la cuota ya no pertenece al plan
//   vigente: 409 sin registrar el pago ni el recargo. La concurrencia real se prueba sobre
//   PostgreSQL en tests/integration/pagos.concurrencia.int.test.ts.
const mockTx = {
    $queryRaw: jest.fn(),
    planPago: { findMany: jest.fn(), vigente: jest.fn() },
    // groupBy: sumas por plan de la conservación del saldo entre versiones (evaluarBaseFinanciacion).
    cuotaPlanPago: { update: jest.fn(), findMany: jest.fn(), groupBy: jest.fn(async (): Promise<unknown[]> => []) },
    pagoRegistrado: { create: jest.fn(), aggregate: jest.fn(), groupBy: jest.fn(async () => []) },
    venta: { update: jest.fn() },
    reserva: { findUnique: jest.fn() },
    correccionMontoVenta: { findMany: jest.fn() },
};

jest.mock('../../../src/config/prisma', () => ({
    __esModule: true,
    default: {
        venta: { findUnique: jest.fn() },
        planPago: { findMany: jest.fn(), vigente: jest.fn() },
        cuotaPlanPago: { findUnique: jest.fn() },
        $transaction: jest.fn(async (cb: (tx: unknown) => unknown) => cb(mockTx)),
    },
}));

import prismaReal from '../../../src/config/prisma';
import {
    aplicarRecargoManualEnVenta,
    MENSAJE_PLAN_REEMPLAZADO_PAGO,
    MENSAJE_PLAN_REEMPLAZADO_RECARGO,
    registrarPagoEnVenta,
} from '../../../src/services/pago.service';
import { MENSAJE_FINANCIACION_REQUIERE_REVISION } from '../../../src/services/pago.shared';

type Mock = jest.Mock;
const prisma = prismaReal as unknown as {
    venta: { findUnique: Mock };
    planPago: { findMany: Mock; vigente: Mock };
    cuotaPlanPago: { findUnique: Mock };
    $transaction: Mock;
};

const MENSAJE_CANCELADA = 'No se pueden registrar pagos ni recargos sobre una venta cancelada';
const VENCIDA = new Date('2026-01-10T12:00:00.000Z');
const FUTURA = new Date('2099-01-10T12:00:00.000Z');

type CuotaRow = Record<string, unknown>;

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

function buildCuota(overrides: CuotaRow = {}): CuotaRow {
    return {
        id: 70,
        planPagoId: 7,
        numeroCuota: 1,
        fechaVencimiento: FUTURA,
        montoOriginal: 10000,
        montoRecargoManual: 0,
        montoTotalExigible: 10000,
        montoPagado: 3500,
        saldoPendiente: 6500,
        estadoCuota: 'PAGO_PARCIAL',
        ...overrides,
    };
}

/** Estado de la venta que devuelve el SELECT … FOR NO KEY UPDATE dentro de la transacción. */
let ventaBloqueada: { estado: string; estadoOperativo: string; monto?: number; moneda?: string };
/** Cuota releída dentro de la transacción (con el lock tomado). */
let cuotaBloqueada: CuotaRow;
/** Plan vigente releído dentro de la transacción; null = el de la cuota releída (id 7). */
let planEnTransaccion: { id: number; cuotas: CuotaRow[] } | null;
/** Pagos de la venta imputados a planes ya reemplazados (no aparecen en las cuotas del plan vigente). */
let pagosAnteriores: number;
/** Planes de la venta para la base de M3 (evaluarBaseFinanciacion). */
let planesBase: unknown[];
/** M3 (#401): las cuotas de cada plan de la base suman su importe nominal (capital, sin recargos). */
const capitalPorPlan = async () =>
    (planesBase as Array<{ id: number; montoTotalPlanificado: number }>).map((p) => ({
        planPagoId: p.id, _sum: { montoOriginal: p.montoTotalPlanificado },
    }));

function stubCuota(previa: CuotaRow, enTransaccion: CuotaRow = previa) {
    prisma.cuotaPlanPago.findUnique.mockResolvedValue(previa);
    prisma.planPago.vigente.mockResolvedValue({ id: 7, cuotas: [previa] });
    cuotaBloqueada = enTransaccion;
}

beforeEach(() => {
    jest.clearAllMocks();
    prisma.venta.findUnique.mockResolvedValue({ id: 1, estado: 'INICIADA', estadoOperativo: 'OPERATIVO' });
    ventaBloqueada = { estado: 'INICIADA', estadoOperativo: 'OPERATIVO', monto: 10000, moneda: 'ARS' };
    planEnTransaccion = null;
    stubCuota(buildCuota());
    mockTx.$queryRaw.mockImplementation(async () => [ventaBloqueada]);
    mockTx.planPago.vigente.mockImplementation(async () => planEnTransaccion ?? { id: 7, cuotas: [cuotaBloqueada] });
    // El update persiste en la "fila": el findMany posterior (resumen) ve la cuota actualizada.
    mockTx.cuotaPlanPago.update.mockImplementation(async ({ data }: { data: CuotaRow }) => {
        cuotaBloqueada = { ...cuotaBloqueada, ...data };
        return cuotaBloqueada;
    });
    mockTx.cuotaPlanPago.findMany.mockImplementation(async () => [cuotaBloqueada]);
    mockTx.pagoRegistrado.create.mockImplementation(async ({ data }: { data: CuotaRow }) => ({ id: 900, ...data }));
    // Σ pagos de la venta (estado de cobro): por defecto, los reflejados en la cuota del plan vigente.
    pagosAnteriores = 0;
    mockTx.pagoRegistrado.aggregate.mockImplementation(async () => ({
        _sum: { monto: pagosAnteriores + Number(cuotaBloqueada.montoPagado) },
    }));
    mockTx.venta.update.mockResolvedValue({});
    // Base de la financiación (M3): venta de 10000 sin seña, plan inicial de 10000 → coherente.
    planesBase = [{ id: 7, version: 1, tipoFinanciacion: 'CUOTAS_FIJAS', montoAnticipo: 0, montoTotalPlanificado: 10000, moneda: 'ARS', origen: 'INICIAL', esVigente: true }];
    despacharFindMany(mockTx.planPago, () => planesBase);
    despacharFindMany(prisma.planPago, () => planesBase);
    mockTx.cuotaPlanPago.groupBy.mockImplementation(capitalPorPlan);
    mockTx.correccionMontoVenta.findMany.mockResolvedValue([]);
    mockTx.reserva.findUnique.mockResolvedValue(null);
});

const pagar = (monto: number) =>
    registrarPagoEnVenta(1, { cuotaId: 70, fechaPago: '2026-02-01T10:00:00.000Z', monto, medioPago: 'EFECTIVO' });

const recargar = (montoRecargo: number) => aplicarRecargoManualEnVenta(1, { cuotaId: 70, montoRecargo });

/** SQL de cada llamada a $queryRaw (tagged template). */
const sqlDeLocks = () => mockTx.$queryRaw.mock.calls.map(([strings]) => (strings as TemplateStringsArray).join('?'));

describe('registrarPagoEnVenta — concurrencia (bug QA 22, #399)', () => {
    test('bloquea primero la venta (FOR NO KEY UPDATE) y relee el plan vigente antes de registrar el pago', async () => {
        await pagar(3000);

        const sql = sqlDeLocks();
        expect(sql).toHaveLength(1);
        expect(sql[0]).toMatch(/FROM "Venta" WHERE "id" = \? FOR NO KEY UPDATE/);
        expect(mockTx.$queryRaw.mock.calls[0][1]).toBe(1);
        expect(mockTx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
            mockTx.planPago.vigente.mock.invocationCallOrder[0],
        );
        expect(mockTx.planPago.vigente.mock.invocationCallOrder[0]).toBeLessThan(
            mockTx.pagoRegistrado.create.mock.invocationCallOrder[0],
        );
        expect(mockTx.planPago.vigente).toHaveBeenCalledWith(
            expect.objectContaining({ where: { ventaId: 1, esVigente: true } }),
        );
    });

    test('el pago se imputa al plan vigente releído con el lock', async () => {
        await pagar(3000);

        expect(mockTx.pagoRegistrado.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ ventaId: 1, planPagoId: 7, cuotaId: 70, monto: 3000 }),
        });
    });

    test('si el plan se reemplazó después de la validación previa → 409 sin registrar el pago ni tocar cuotas', async () => {
        planEnTransaccion = { id: 8, cuotas: [buildCuota({ id: 80, planPagoId: 8, montoPagado: 0, saldoPendiente: 6500 })] };

        await expect(pagar(3000)).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_PLAN_REEMPLAZADO_PAGO });
        expect(mockTx.pagoRegistrado.create).not.toHaveBeenCalled();
        expect(mockTx.cuotaPlanPago.update).not.toHaveBeenCalled();
        expect(mockTx.venta.update).not.toHaveBeenCalled();
    });

    test('pago válido: montoPagado, saldo, estado de la cuota y estadoCobro se actualizan', async () => {
        const result = await pagar(3000);

        expect(mockTx.cuotaPlanPago.update).toHaveBeenCalledWith({
            where: { id: 70 },
            data: expect.objectContaining({ montoPagado: 6500, saldoPendiente: 3500, estadoCuota: 'PAGO_PARCIAL' }),
        });
        expect(mockTx.venta.update).toHaveBeenCalledWith({
            where: { id: 1 },
            data: expect.objectContaining({ estadoCobro: 'EN_CURSO' }),
        });
        expect(result.resumen).toEqual(expect.objectContaining({ montoTotalPagado: 6500, saldoPendienteTotal: 3500 }));
    });

    // Reproducción del bug: saldo 6500 y dos pagos de 3000 en paralelo. El segundo leyó saldo 6500
    // antes de la transacción, pero con el lock ve la cuota ya actualizada por el primero.
    test('el segundo pago calcula sobre la cuota releída con el lock: sin lost update', async () => {
        stubCuota(buildCuota(), buildCuota({ montoPagado: 6500, saldoPendiente: 3500 }));

        await pagar(3000);

        expect(mockTx.cuotaPlanPago.update).toHaveBeenCalledWith({
            where: { id: 70 },
            data: expect.objectContaining({ montoPagado: 9500, saldoPendiente: 500 }),
        });
    });

    test('si con el saldo actualizado el pago lo supera → 409 sin registrar el pago ni tocar la cuota', async () => {
        stubCuota(buildCuota(), buildCuota({ montoPagado: 9500, saldoPendiente: 500 }));

        await expect(pagar(3000)).rejects.toMatchObject({
            statusCode: 409,
            message: 'El monto del pago supera el saldo pendiente de la cuota',
        });
        expect(mockTx.pagoRegistrado.create).not.toHaveBeenCalled();
        expect(mockTx.cuotaPlanPago.update).not.toHaveBeenCalled();
        expect(mockTx.venta.update).not.toHaveBeenCalled();
    });

    test('si la cuota quedó paga al tomar el lock → 409 sin registrar el pago', async () => {
        stubCuota(buildCuota(), buildCuota({ montoPagado: 10000, saldoPendiente: 0, estadoCuota: 'PAGA' }));

        await expect(pagar(3000)).rejects.toMatchObject({
            statusCode: 409,
            message: 'La cuota ya está paga o no tiene saldo pendiente',
        });
        expect(mockTx.pagoRegistrado.create).not.toHaveBeenCalled();
        expect(mockTx.cuotaPlanPago.update).not.toHaveBeenCalled();
    });
});

describe('registrarPagoEnVenta — venta cancelada o eliminada (PAG-28)', () => {
    test('venta CANCELADA → 409 sin abrir la transacción', async () => {
        prisma.venta.findUnique.mockResolvedValue({ id: 1, estado: 'CANCELADA', estadoOperativo: 'OPERATIVO' });

        await expect(pagar(3000)).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_CANCELADA });
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    test.each([
        ['cancelada', { estado: 'CANCELADA', estadoOperativo: 'OPERATIVO' }, MENSAJE_CANCELADA],
        ['eliminada', { estado: 'INICIADA', estadoOperativo: 'ELIMINADO' }, 'La venta está eliminada'],
    ])('venta %s por otra operación mientras se registraba el pago → 409 sin registrarlo', async (_caso, estadoEnTx, mensaje) => {
        ventaBloqueada = estadoEnTx;

        await expect(pagar(3000)).rejects.toMatchObject({ statusCode: 409, message: mensaje });
        expect(mockTx.pagoRegistrado.create).not.toHaveBeenCalled();
        expect(mockTx.cuotaPlanPago.update).not.toHaveBeenCalled();
    });
});

describe('aplicarRecargoManualEnVenta — concurrencia (bug QA 22, #399) y venta cancelada (PAG-28)', () => {
    beforeEach(() => {
        stubCuota(buildCuota({ fechaVencimiento: VENCIDA }));
    });

    test('bloquea primero la venta y relee el plan vigente antes de aplicar el recargo', async () => {
        await recargar(500);

        const sql = sqlDeLocks();
        expect(sql).toHaveLength(1);
        expect(sql[0]).toMatch(/"Venta".*FOR NO KEY UPDATE/);
        expect(mockTx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(
            mockTx.planPago.vigente.mock.invocationCallOrder[0],
        );
        expect(mockTx.planPago.vigente.mock.invocationCallOrder[0]).toBeLessThan(
            mockTx.cuotaPlanPago.update.mock.invocationCallOrder[0],
        );
    });

    test('si el plan se reemplazó después de la validación previa → 409 sin aplicar el recargo', async () => {
        planEnTransaccion = { id: 8, cuotas: [buildCuota({ id: 80, planPagoId: 8, fechaVencimiento: VENCIDA })] };

        await expect(recargar(500)).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_PLAN_REEMPLAZADO_RECARGO });
        expect(mockTx.cuotaPlanPago.update).not.toHaveBeenCalled();
        expect(mockTx.venta.update).not.toHaveBeenCalled();
    });

    test('calcula sobre la cuota releída: no pisa un pago confirmado en el medio', async () => {
        stubCuota(
            buildCuota({ fechaVencimiento: VENCIDA }),
            buildCuota({ fechaVencimiento: VENCIDA, montoPagado: 6500, saldoPendiente: 3500 }),
        );

        await recargar(500);

        expect(mockTx.cuotaPlanPago.update).toHaveBeenCalledWith({
            where: { id: 70 },
            data: expect.objectContaining({ montoRecargoManual: 500, montoTotalExigible: 10500, saldoPendiente: 4000 }),
        });
    });

    test('si la cuota quedó paga al tomar el lock → 409 sin aplicar el recargo', async () => {
        stubCuota(
            buildCuota({ fechaVencimiento: VENCIDA }),
            buildCuota({ fechaVencimiento: VENCIDA, montoPagado: 10000, saldoPendiente: 0, estadoCuota: 'PAGA' }),
        );

        await expect(recargar(500)).rejects.toMatchObject({ statusCode: 409 });
        expect(mockTx.cuotaPlanPago.update).not.toHaveBeenCalled();
    });

    test('venta CANCELADA → 409 sin abrir la transacción', async () => {
        prisma.venta.findUnique.mockResolvedValue({ id: 1, estado: 'CANCELADA', estadoOperativo: 'OPERATIVO' });

        await expect(recargar(500)).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_CANCELADA });
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    test('venta cancelada mientras se aplicaba el recargo → 409 sin aplicarlo', async () => {
        ventaBloqueada = { estado: 'CANCELADA', estadoOperativo: 'OPERATIVO' };

        await expect(recargar(500)).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_CANCELADA });
        expect(mockTx.cuotaPlanPago.update).not.toHaveBeenCalled();
    });
});

describe('estado de cobro con pagos de planes reemplazados (AI-063)', () => {
    const cuotaPlanNuevoSinPagos = () =>
        buildCuota({ fechaVencimiento: VENCIDA, montoPagado: 0, saldoPendiente: 6000, montoTotalExigible: 6000, montoOriginal: 6000, estadoCuota: 'PENDIENTE' });

    test('un recargo sobre un plan sin pagos de una venta con pagos anteriores deja EN_CURSO', async () => {
        stubCuota(cuotaPlanNuevoSinPagos());
        pagosAnteriores = 4000;

        await recargar(200);

        expect(mockTx.pagoRegistrado.aggregate).toHaveBeenCalledWith({ where: { ventaId: 1 }, _sum: { monto: true } });
        expect(mockTx.venta.update).toHaveBeenCalledWith({ where: { id: 1 }, data: expect.objectContaining({ estadoCobro: 'EN_CURSO' }) });
    });

    test('sin pagos en la venta, el recargo deja PENDIENTE como antes', async () => {
        stubCuota(cuotaPlanNuevoSinPagos());

        await recargar(200);

        expect(mockTx.venta.update).toHaveBeenCalledWith({ where: { id: 1 }, data: expect.objectContaining({ estadoCobro: 'PENDIENTE' }) });
    });
});

// M3 (AI-063): con la venta bloqueada se evalúa la base de la financiación. Si no es coherente, ni el
// pago ni el recargo escriben (la consulta sigue disponible; el estado de cobro no cambia).
describe('financiación que requiere revisión (M3)', () => {
    beforeEach(() => {
        // Plan inicial cargado sobre el monto bruto con una seña aparte: 10000 + 1000 ≠ 10000.
        mockTx.reserva.findUnique.mockResolvedValue({ sena: 1000, monedaSena: 'ARS' });
        stubCuota(buildCuota({ fechaVencimiento: VENCIDA }));
    });

    test.each([
        ['pago', () => pagar(1000)],
        ['recargo', () => recargar(500)],
    ])('%s → 409 sin escrituras', async (_op, operar) => {
        await expect(operar()).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_FINANCIACION_REQUIERE_REVISION });
        expect(mockTx.pagoRegistrado.create).not.toHaveBeenCalled();
        expect(mockTx.cuotaPlanPago.update).not.toHaveBeenCalled();
        expect(mockTx.venta.update).not.toHaveBeenCalled();
        expect(mockTx.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(mockTx.planPago.findMany.mock.invocationCallOrder[0]);
    });
});

// Revisión de #434: con más de un plan vigente no se elige ninguno, ni antes ni con la venta bloqueada.
describe('más de un plan vigente (M3, MULTIPLES_PLANES_VIGENTES)', () => {
    const dos = [{ id: 7, cuotas: [buildCuota({ fechaVencimiento: VENCIDA })] }, { id: 8, cuotas: [] }];

    test.each([
        ['pago', () => pagar(1000)],
        ['recargo', () => recargar(500)],
    ])('%s: la validación previa no elige un plan → 409 sin abrir la transacción', async (_op, operar) => {
        stubCuota(buildCuota({ fechaVencimiento: VENCIDA }));
        prisma.planPago.vigente.mockResolvedValue(dos);

        await expect(operar()).rejects.toMatchObject({ statusCode: 409, message: MENSAJE_FINANCIACION_REQUIERE_REVISION, causa: 'MULTIPLES_PLANES_VIGENTES' });
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    test.each([
        ['pago', () => pagar(1000)],
        ['recargo', () => recargar(500)],
    ])('%s: si aparece un segundo vigente al tomar el lock → 409 sin escrituras', async (_op, operar) => {
        stubCuota(buildCuota({ fechaVencimiento: VENCIDA }));
        planesBase = [
            { id: 7, version: 1, tipoFinanciacion: 'CUOTAS_FIJAS', montoAnticipo: 0, montoTotalPlanificado: 10000, moneda: 'ARS', origen: 'INICIAL', esVigente: true },
            { id: 8, version: 2, tipoFinanciacion: 'CUOTAS_FIJAS', montoAnticipo: 0, montoTotalPlanificado: 10000, moneda: 'ARS', origen: 'REFINANCIACION', esVigente: true },
        ];

        await expect(operar()).rejects.toMatchObject({ statusCode: 409, causa: 'MULTIPLES_PLANES_VIGENTES' });
        expect(mockTx.pagoRegistrado.create).not.toHaveBeenCalled();
        expect(mockTx.cuotaPlanPago.update).not.toHaveBeenCalled();
        expect(mockTx.venta.update).not.toHaveBeenCalled();
    });

    test('cadena sin versión 1 al tomar el lock → 409 CADENA_FINANCIACION_INCOMPLETA sin escrituras', async () => {
        planesBase = [{ id: 8, version: 2, tipoFinanciacion: 'CUOTAS_FIJAS', montoAnticipo: 0, montoTotalPlanificado: 10000, moneda: 'ARS', origen: 'REFINANCIACION', esVigente: true }];

        await expect(pagar(1000)).rejects.toMatchObject({ statusCode: 409, causa: 'CADENA_FINANCIACION_INCOMPLETA' });
        expect(mockTx.pagoRegistrado.create).not.toHaveBeenCalled();
        expect(mockTx.cuotaPlanPago.update).not.toHaveBeenCalled();
    });
});

// AI-071 (#430): el plan tiene moneda propia. Un plan en otra moneda que la venta no deja la
// financiación en revisión (no se compara contra monto − seña); versiones en monedas distintas, sí.
describe('moneda propia del plan (AI-071)', () => {
    test('plan en ARS de una venta en USD: el pago se registra aunque el plan no cierre con monto − seña', async () => {
        ventaBloqueada = { estado: 'INICIADA', estadoOperativo: 'OPERATIVO', monto: 120, moneda: 'USD' } as typeof ventaBloqueada;
        mockTx.reserva.findUnique.mockResolvedValue({ sena: 20, monedaSena: 'USD' });

        await expect(pagar(1000)).resolves.toBeDefined();
        expect(mockTx.pagoRegistrado.create).toHaveBeenCalledTimes(1);
    });

    test('la misma diferencia con el plan en la moneda de la venta sigue en revisión (PLAN_INICIAL_NO_COINCIDE)', async () => {
        ventaBloqueada = { estado: 'INICIADA', estadoOperativo: 'OPERATIVO', monto: 120, moneda: 'ARS' } as typeof ventaBloqueada;
        mockTx.reserva.findUnique.mockResolvedValue({ sena: 20, monedaSena: 'ARS' });

        await expect(pagar(1000)).rejects.toMatchObject({ statusCode: 409, causa: 'PLAN_INICIAL_NO_COINCIDE' });
        expect(mockTx.pagoRegistrado.create).not.toHaveBeenCalled();
    });

    test('con la seña en otra moneda (AI-080) esa diferencia no deja la venta en revisión: el pago se registra', async () => {
        ventaBloqueada = { estado: 'INICIADA', estadoOperativo: 'OPERATIVO', monto: 120, moneda: 'ARS' } as typeof ventaBloqueada;
        mockTx.reserva.findUnique.mockResolvedValue({ sena: 20, monedaSena: 'USD' });

        await expect(pagar(1000)).resolves.toBeDefined();
        expect(mockTx.pagoRegistrado.create).toHaveBeenCalledTimes(1);
    });

    test('versiones del plan en monedas distintas → 409 MONEDA_PLANES_DISTINTAS sin escrituras', async () => {
        ventaBloqueada = { estado: 'INICIADA', estadoOperativo: 'OPERATIVO', monto: 10000, moneda: 'ARS' } as typeof ventaBloqueada;
        planesBase = [
            { id: 6, version: 1, tipoFinanciacion: 'CUOTAS_FIJAS', montoAnticipo: 0, montoTotalPlanificado: 10000, moneda: 'ARS', origen: 'INICIAL', esVigente: false },
            { id: 7, version: 2, tipoFinanciacion: 'CUOTAS_FIJAS', montoAnticipo: 0, montoTotalPlanificado: 10000, moneda: 'USD', origen: 'REFINANCIACION', esVigente: true },
        ];

        await expect(pagar(1000)).rejects.toMatchObject({ statusCode: 409, causa: 'MONEDA_PLANES_DISTINTAS' });
        expect(mockTx.pagoRegistrado.create).not.toHaveBeenCalled();
    });
});
