// #355 (AI-067): la API de ventas informa la moneda del plan vigente, que es la pactada de la venta.
// PostgreSQL real y services reales: alta en ARS y en USD, venta sin plan, reemplazo del plan (conserva la
// moneda) y venta cancelada (conserva su plan y su moneda). Sin conversión.
import { createVenta, getAllVentas, getVentaById, updateVenta } from '../../src/services/venta.service';
import { createPlanPagoInicial, reemplazarPlanPagoVigente } from '../../src/services/pago.service';
import { fechaCorte, getReporteVentas } from '../../src/services/reporte.service';
import { crearLote, crearPersona, prisma, resetDb } from './support/db';

let secuencia = 0;

async function ventaCon(moneda: 'ARS' | 'USD' | null, monto = 18000) {
    const lote = await crearLote();
    await prisma.lote.update({ where: { id: lote.id }, data: { precio: String(monto) } });
    const comprador = await crearPersona();
    const venta = await createVenta({
        loteId: lote.id, compradorId: comprador.id, numero: `V-355-${++secuencia}`,
        fechaVenta: new Date().toISOString(), monto, tipoPago: 'CUOTAS', moneda: moneda ?? 'USD',
    } as any);
    if (moneda) {
        await createPlanPagoInicial(venta.id, {
            nombre: 'Plan', tipoFinanciacion: 'CUOTAS_FIJAS', moneda, cantidadCuotas: 2,
            montoTotalPlanificado: monto, fechaInicio: new Date().toISOString(),
            cuotas: [1, 2].map((n) => ({
                numeroCuota: n, tipoCuota: 'CUOTA', montoOriginal: monto / 2,
                fechaVencimiento: new Date(Date.now() + n * 30 * 86_400_000).toISOString(),
            })),
        } as any);
    }
    return venta.id;
}

const monedas = (v: any) => v.planPagos.map((p: { moneda: string }) => p.moneda);

beforeEach(async () => {
    await resetDb();
});

afterAll(async () => {
    await prisma.$disconnect();
});

describe('moneda de la venta en la API (#355)', () => {
    test('detalle y listado informan la moneda del plan vigente; sin plan, ninguna', async () => {
        const ars = await ventaCon('ARS');
        const usd = await ventaCon('USD');
        const sinPlan = await ventaCon(null);

        expect(monedas(await getVentaById(ars))).toEqual(['ARS']);
        expect(monedas(await getVentaById(usd))).toEqual(['USD']);
        expect(monedas(await getVentaById(sinPlan))).toEqual([]);

        const lista = await getAllVentas();
        const porId = new Map(lista.map((v: any) => [v.id, monedas(v)]));
        expect(porId.get(ars)).toEqual(['ARS']);
        expect(porId.get(usd)).toEqual(['USD']);
        expect(porId.get(sinPlan)).toEqual([]);

        // El monto no se convierte: es el mismo número en las dos monedas.
        expect(String((await getVentaById(ars)).monto)).toBe('18000');
    });

    test('el reemplazo conserva la moneda y la API informa solo el plan vigente', async () => {
        const ventaId = await ventaCon('ARS');
        const ctxPlan = await prisma.planPago.findFirstOrThrow({ where: { ventaId, esVigente: true } });
        await reemplazarPlanPagoVigente(ventaId, {
            nombre: 'Plan corregido', tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: 3,
            fechaInicio: new Date().toISOString(), planVigenteEsperadoId: ctxPlan.id,
            origen: 'CORRECCION', motivo: 'Corrección del cronograma',
            cuotas: [1, 2, 3].map((n) => ({
                numeroCuota: n, tipoCuota: 'CUOTA', montoOriginal: 6000,
                fechaVencimiento: new Date(Date.now() + n * 30 * 86_400_000).toISOString(),
            })),
        } as any);

        const venta: any = await getVentaById(ventaId);
        expect(venta.planPagos).toHaveLength(1);
        expect(venta.planPagos[0].id).not.toBe(ctxPlan.id);
        expect(monedas(venta)).toEqual(['ARS']);
    });

    test('venta cancelada: conserva su plan y su moneda, igual que el reporte de ventas', async () => {
        const ventaId = await ventaCon('ARS');
        await updateVenta(ventaId, { estado: 'CANCELADA', fechaCancelacion: new Date().toISOString(), motivoCancelacion: 'Prueba #355' } as any);

        const venta: any = await getVentaById(ventaId);
        expect(venta.estado).toBe('CANCELADA');
        expect(monedas(venta)).toEqual(['ARS']);

        const hoy = fechaCorte();
        const enArs = await getReporteVentas({ desde: hoy, hasta: hoy, moneda: 'ARS' });
        expect(enArs.filas.find((f) => f.ventaId === ventaId)?.moneda).toBe('ARS');
        const enUsd = await getReporteVentas({ desde: hoy, hasta: hoy, moneda: 'USD' });
        expect(enUsd.filas.map((f) => f.ventaId)).not.toContain(ventaId);
    });
});
