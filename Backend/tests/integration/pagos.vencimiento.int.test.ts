// #348 (AI-066): vencimiento de cuotas con el día de Buenos Aires, contra PostgreSQL real y services reales.
//
// El proceso corre en UTC, como Cloud Run. Con el reloj fijado en distintos horarios de Argentina, el
// contexto de pagos (estaVencida y resumen.cuotasVencidas), la validación del recargo por mora y el
// reporte de cuotas vencidas tienen que decidir lo mismo sobre las mismas cuotas persistidas.
process.env.TZ = 'UTC';

import { createVenta } from '../../src/services/venta.service';
import {
    aplicarRecargoManualEnVenta,
    createPlanPagoInicial,
    getPagosContextByVentaId,
    registrarPagoEnVenta,
} from '../../src/services/pago.service';
import { getReporteCuotasVencidas } from '../../src/services/reporte.service';
import { fijarAhora } from '../support/fakes/cuotaVencida.fake';
import { crearLote, crearPersona, prisma, resetDb, resultado } from './support/db';

const porId = (a: number, b: number) => a - b;

// Horarios del 14/12/2026 y del 15/12/2026 en Argentina (UTC-3), expresados en UTC.
const AR_14_2030 = '2026-12-14T23:30:00.000Z';
const AR_14_2130 = '2026-12-15T00:30:00.000Z';
const AR_14_2330 = '2026-12-15T02:30:00.000Z';
const AR_15_0030 = '2026-12-15T03:30:00.000Z';

/**
 * Cronograma (USD, 5 × 3000) con las dos representaciones guardadas de una fecha calendario:
 *   1: 10/12 12:00Z, se paga completa
 *   2: 14/12 00:00Z (API con "YYYY-MM-DD"), pago parcial de 1000
 *   3: 14/12 12:00Z (frontend), sin pagos
 *   4: 31/12 12:00Z (cambio de año)
 *   5: 31/01/2027 12:00Z
 */
const VENCIMIENTOS = [
    '2026-12-10T12:00:00.000Z',
    '2026-12-14T00:00:00.000Z',
    '2026-12-14T12:00:00.000Z',
    '2026-12-31T12:00:00.000Z',
    '2027-01-31T12:00:00.000Z',
];

async function ventaConCuotas() {
    fijarAhora('2026-12-01T15:00:00.000Z');
    const lote = await crearLote();
    await prisma.lote.update({ where: { id: lote.id }, data: { precio: '15000' } });
    const comprador = await crearPersona();
    const venta = await createVenta({
        loteId: lote.id, compradorId: comprador.id, numero: 'V-348',
        fechaVenta: '2026-12-01T15:00:00.000Z', monto: 15000, tipoPago: 'CUOTAS',
    } as any);
    const plan = await createPlanPagoInicial(venta.id, {
        nombre: 'Plan 348', tipoFinanciacion: 'CUOTAS_FIJAS', moneda: 'USD', cantidadCuotas: VENCIMIENTOS.length,
        montoTotalPlanificado: 15000, fechaInicio: '2026-12-01T12:00:00.000Z',
        cuotas: VENCIMIENTOS.map((fechaVencimiento, i) => ({
            numeroCuota: i + 1, tipoCuota: 'CUOTA', fechaVencimiento, montoOriginal: 3000,
        })),
    } as any);
    const ids = plan!.cuotas.map((c: { id: number }) => c.id);
    const pagar = (cuotaId: number, monto: number) =>
        registrarPagoEnVenta(venta.id, { cuotaId, fechaPago: new Date().toISOString(), monto, medioPago: 'EFECTIVO' });
    await pagar(ids[0], 3000);
    await pagar(ids[1], 1000);
    return { ventaId: venta.id, ids };
}

/** Cuotas vencidas según pagos (cada cuota y el resumen) y según el reporte, con el reloj fijado en `instante`. */
async function vencidasEn(ventaId: number, instante: string) {
    fijarAhora(instante);
    const ctx = await getPagosContextByVentaId(ventaId);
    const reporte = await getReporteCuotasVencidas({ moneda: 'USD' } as any);
    const enPagos = ctx.cuotas.filter((c: any) => c.estaVencida).map((c: any) => c.id).sort(porId);
    return {
        enPagos,
        resumen: ctx.resumen.cuotasVencidas,
        enReporte: reporte.filas.map((f) => f.cuotaId).sort(porId),
        corte: reporte.corte,
    };
}

beforeEach(async () => {
    await resetDb();
});

afterEach(() => {
    jest.useRealTimers();
});

afterAll(async () => {
    await prisma.$disconnect();
});

describe('vencimiento con el día de Buenos Aires con el proceso en UTC (#348)', () => {
    test('una cuota que vence hoy no está vencida hasta que empieza el día siguiente en Argentina; pagos y reporte coinciden', async () => {
        const { ventaId, ids } = await ventaConCuotas();

        for (const instante of [AR_14_2030, AR_14_2130, AR_14_2330]) {
            const r = await vencidasEn(ventaId, instante);
            expect({ instante, ...r }).toEqual({ instante, enPagos: [], resumen: 0, enReporte: [], corte: '2026-12-14' });
        }

        // 15/12 00:30 de Argentina: vencen la parcial (00:00Z) y la pendiente (12:00Z); la pagada no.
        const r = await vencidasEn(ventaId, AR_15_0030);
        const esperadas = [ids[1], ids[2]].sort(porId);
        expect(r).toEqual({ enPagos: esperadas, resumen: 2, enReporte: esperadas, corte: '2026-12-15' });
    });

    test('recargo por mora: rechazado durante el día de vencimiento, aceptado desde el día siguiente', async () => {
        const { ventaId, ids } = await ventaConCuotas();

        for (const instante of [AR_14_2130, AR_14_2330]) {
            fijarAhora(instante);
            const r = await resultado(aplicarRecargoManualEnVenta(ventaId, { cuotaId: ids[2], montoRecargo: 150 }));
            expect(r.ok).toBe(false);
            expect(!r.ok && r.error.statusCode).toBe(409);
            expect(!r.ok && r.error.message).toBe('Solo se puede aplicar recargo a una cuota vencida con saldo pendiente');
        }
        const sinRecargo = await prisma.cuotaPlanPago.findUniqueOrThrow({ where: { id: ids[2] } });
        expect(sinRecargo.montoRecargoManual.toFixed(2)).toBe('0.00');

        fijarAhora(AR_15_0030);
        await aplicarRecargoManualEnVenta(ventaId, { cuotaId: ids[2], montoRecargo: 150 });
        const conRecargo = await prisma.cuotaPlanPago.findUniqueOrThrow({ where: { id: ids[2] } });
        expect(conRecargo.saldoPendiente.toFixed(2)).toBe('3150.00');

        // El reporte incluye la cuota con su recargo y la parcial por lo que falta.
        const reporte = await getReporteCuotasVencidas({ moneda: 'USD' } as any);
        expect(reporte.saldoVencido).toBe('5150.00');
    });

    test('la cuota pagada no vence; cambio de año: la del 31/12 vence recién el 01/01 de Argentina', async () => {
        const { ventaId, ids } = await ventaConCuotas();

        const antes = await vencidasEn(ventaId, '2027-01-01T02:59:59.000Z'); // 31/12 23:59:59 AR
        expect(antes.enPagos).toEqual([ids[1], ids[2]].sort(porId));
        expect(antes.enReporte).toEqual(antes.enPagos);
        expect(antes.corte).toBe('2026-12-31');

        const despues = await vencidasEn(ventaId, '2027-01-01T03:00:00.000Z'); // 01/01 00:00 AR
        expect(despues.enPagos).toEqual([ids[1], ids[2], ids[3]].sort(porId));
        expect(despues.enReporte).toEqual(despues.enPagos);
        expect(despues.resumen).toBe(3);
        expect(despues.enPagos).not.toContain(ids[0]);
    });
});
