// Reporte de ventas por período contra PostgreSQL real (CCLF-54, subtarea 38.3).
// Verifica lo que el fake de Prisma no puede: que la base acepte la consulta (OR por fecha y estado,
// filtro por la moneda pactada y por relación con el lote) y que los bordes de día de
// Buenos Aires se respeten con timestamps reales.
import { getReporteVentas } from '../../src/services/reporte.service';
import { prisma, resetDb, crearLote, crearPersona } from './support/db';

type DatosVenta = {
    loteId: number;
    estado?: 'INICIADA' | 'CON_BOLETO' | 'ESCRITURADO' | 'CANCELADA';
    fechaVenta: string;
    monto: string;
    fechaEscrituraReal?: string;
    fechaCancelacion?: string;
    estadoOperativo?: 'OPERATIVO' | 'ELIMINADO';
    planes?: Array<'ARS' | 'USD'>;
    /** Venta.moneda. Puede no ser la de los planes (AI-071). */
    moneda?: 'ARS' | 'USD';
};

let numeroVenta = 0;

async function crearVenta(d: DatosVenta) {
    const comprador = await crearPersona();
    const venta = await prisma.venta.create({
        data: {
            numero: `INT-${++numeroVenta}`,
            loteId: d.loteId,
            fechaVenta: new Date(d.fechaVenta),
            monto: d.monto,
            // AI-067: moneda pactada de la venta (la de sus planes; USD sin plan, salvo que se indique).
            moneda: d.moneda ?? d.planes?.[d.planes.length - 1] ?? 'USD',
            estado: d.estado ?? 'INICIADA',
            estadoOperativo: d.estadoOperativo ?? 'OPERATIVO',
            fechaEscrituraReal: d.fechaEscrituraReal ? new Date(d.fechaEscrituraReal) : null,
            fechaCancelacion: d.fechaCancelacion ? new Date(d.fechaCancelacion) : null,
            tipoPago: 'CONTADO',
            compradorId: comprador.id,
        },
    });
    const planes = d.planes ?? [];
    for (const [i, moneda] of planes.entries()) {
        const version = i + 1;
        const vigente = version === planes.length;
        await prisma.planPago.create({
            data: {
                ventaId: venta.id,
                nombre: `Plan ${version}`,
                estadoPlan: vigente ? 'VIGENTE' : 'REEMPLAZADO',
                esVigente: vigente,
                tipoFinanciacion: 'CONTADO',
                moneda,
                cantidadCuotas: 1,
                montoTotalPlanificado: d.monto,
                montoFinanciado: d.monto,
                fechaInicio: new Date(d.fechaVenta),
                version,
                // AI-063: toda versión nueva registra su origen (la versión 1 la marca la base).
                ...(version > 1 ? { origen: 'REFINANCIACION' as const, motivo: 'Refinanciación (prueba)' } : {}),
            },
        });
    }
    return venta;
}

const USD = { desde: '2026-11-01', hasta: '2026-11-30', moneda: 'USD' as const };
const ARS = { ...USD, moneda: 'ARS' as const };
const CERO = { cantidad: 0, monto: '0.00', cantidadAnterior: 0, montoAnterior: '0.00' };

beforeEach(async () => {
    await resetDb();
});

afterAll(async () => {
    await prisma.$disconnect();
});

describe('getReporteVentas contra PostgreSQL', () => {
    test('REP-A2: alta en octubre y escritura en noviembre', async () => {
        const lote = await crearLote();
        const venta = await crearVenta({
            loteId: lote.id,
            estado: 'ESCRITURADO',
            fechaVenta: '2026-10-15T12:00:00Z',
            fechaEscrituraReal: '2026-11-10T12:00:00Z',
            monto: '100000',
            planes: ['USD'],
        });

        const octubre = await getReporteVentas({ desde: '2026-10-01', hasta: '2026-10-31', moneda: 'USD' });
        expect(octubre.tarjetas.iniciadas).toMatchObject({ cantidad: 1, monto: '100000.00' });
        expect(octubre.tarjetas.escrituradas.cantidad).toBe(0);

        const noviembre = await getReporteVentas(USD);
        expect(noviembre.tarjetas.escrituradas).toMatchObject({ cantidad: 1, monto: '100000.00' });
        expect(noviembre.tarjetas.iniciadas).toMatchObject({ cantidad: 0, cantidadAnterior: 1, montoAnterior: '100000.00' });
        expect(noviembre.filas.map((f) => f.ventaId)).toEqual([venta.id]);
    });

    test('bordes de día, moneda pactada, eliminadas y filtro por fracción', async () => {
        const loteA = await crearLote();
        const loteB = await crearLote();
        // 02:59:59 UTC del 01/11 = 31/10 en Buenos Aires → período anterior.
        await crearVenta({ loteId: loteA.id, fechaVenta: '2026-11-01T02:59:59Z', monto: '10000' });
        // 03:00 UTC del 01/11 = 01/11 → período actual (sin plan: USD).
        const borde = await crearVenta({ loteId: loteA.id, fechaVenta: '2026-11-01T03:00:00Z', monto: '20000' });
        // En ARS → solo en el reporte en ARS.
        const ars = await crearVenta({ loteId: loteB.id, fechaVenta: '2026-11-12T12:00:00Z', monto: '9000000', planes: ['ARS', 'ARS'] });
        // Eliminada → fuera.
        await crearVenta({
            loteId: loteB.id,
            estado: 'CANCELADA',
            fechaVenta: '2026-11-10T12:00:00Z',
            fechaCancelacion: '2026-11-11T12:00:00Z',
            monto: '999999',
            estadoOperativo: 'ELIMINADO',
        });

        const r = await getReporteVentas(USD);
        expect(r.moneda).toBe('USD');
        expect(r.tarjetas.iniciadas).toEqual({ cantidad: 1, monto: '20000.00', cantidadAnterior: 1, montoAnterior: '10000.00' });
        expect(r.tarjetas.canceladas.cantidad).toBe(0);
        expect(r.filas.map((f) => [f.ventaId, f.moneda, f.fechaAlta])).toEqual([[borde.id, 'USD', '2026-11-01']]);

        const enArs = await getReporteVentas(ARS);
        expect(enArs.moneda).toBe('ARS');
        expect(enArs.tarjetas.iniciadas).toEqual({ cantidad: 1, monto: '9000000.00', cantidadAnterior: 0, montoAnterior: '0.00' });
        expect(enArs.tarjetas.canceladas.cantidad).toBe(0);
        expect(enArs.filas.map((f) => [f.ventaId, f.moneda, f.fechaAlta])).toEqual([[ars.id, 'ARS', '2026-11-12']]);

        // Fracción y moneda se combinan: la venta en ARS es del lote B.
        expect((await getReporteVentas({ ...USD, fraccion: loteA.fraccionId })).filas.map((f) => f.ventaId)).toEqual([borde.id]);
        expect((await getReporteVentas({ ...ARS, fraccion: loteA.fraccionId })).filas).toEqual([]);
        expect((await getReporteVentas({ ...ARS, fraccion: loteB.fraccionId })).filas.map((f) => f.ventaId)).toEqual([ars.id]);
    });

    test('#446: ventas en las dos monedas y en los dos períodos; cada reporte trae solo las suyas', async () => {
        const lote = await crearLote();
        const crear = (moneda: 'ARS' | 'USD', fechaVenta: string, monto: string, extra: Partial<DatosVenta> = {}) =>
            crearVenta({ loteId: lote.id, moneda, fechaVenta, monto, ...extra });
        // Cada monto es único: una suma cruzada o un período equivocado cambian el total.
        const usdActual = await crear('USD', '2026-11-05T12:00:00Z', '1000.10');
        await crear('USD', '2026-10-10T12:00:00Z', '200.20');
        const usdEscriturada = await crear('USD', '2026-06-01T12:00:00Z', '30.03', {
            estado: 'ESCRITURADO', fechaEscrituraReal: '2026-11-20T12:00:00Z',
        });
        const arsActual = await crear('ARS', '2026-11-06T12:00:00Z', '5000000.50');
        await crear('ARS', '2026-10-11T12:00:00Z', '600000.60');
        const arsCancelada = await crear('ARS', '2026-06-02T12:00:00Z', '70000.07', {
            estado: 'CANCELADA', fechaCancelacion: '2026-11-21T12:00:00Z',
        });

        const usd = await getReporteVentas(USD);
        expect(usd.tarjetas).toEqual({
            iniciadas: { cantidad: 1, monto: '1000.10', cantidadAnterior: 1, montoAnterior: '200.20' },
            escrituradas: { cantidad: 1, monto: '30.03', cantidadAnterior: 0, montoAnterior: '0.00' },
            canceladas: CERO,
        });
        expect(usd.filas.map((f) => [f.ventaId, f.moneda])).toEqual([[usdActual.id, 'USD'], [usdEscriturada.id, 'USD']]);

        const ars = await getReporteVentas(ARS);
        expect(ars.tarjetas).toEqual({
            iniciadas: { cantidad: 1, monto: '5000000.50', cantidadAnterior: 1, montoAnterior: '600000.60' },
            escrituradas: CERO,
            canceladas: { cantidad: 1, monto: '70000.07', cantidadAnterior: 0, montoAnterior: '0.00' },
        });
        expect(ars.filas.map((f) => [f.ventaId, f.moneda])).toEqual([[arsActual.id, 'ARS'], [arsCancelada.id, 'ARS']]);
    });

    test('#446: una venta en USD con el plan en ARS cuenta en el reporte en USD y no en el de ARS', async () => {
        const lote = await crearLote();
        const venta = await crearVenta({
            loteId: lote.id, fechaVenta: '2026-11-12T12:00:00Z', monto: '18000', moneda: 'USD', planes: ['ARS'],
        });

        const usd = await getReporteVentas(USD);
        expect(usd.tarjetas.iniciadas).toEqual({ cantidad: 1, monto: '18000.00', cantidadAnterior: 0, montoAnterior: '0.00' });
        expect(usd.filas.map((f) => [f.ventaId, f.moneda])).toEqual([[venta.id, 'USD']]);

        const ars = await getReporteVentas(ARS);
        expect(ars.tarjetas).toEqual({ iniciadas: CERO, escrituradas: CERO, canceladas: CERO });
        expect(ars.filas).toEqual([]);
    });
});
