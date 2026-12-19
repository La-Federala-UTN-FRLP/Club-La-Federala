// AI-071 (#430) — el plan de pagos tiene moneda propia, que puede diferir de la de la venta (por ejemplo,
// venta en USD con cuotas en ARS). PostgreSQL real y services reales, sin conversiones:
// - misma moneda: el total del plan es exactamente monto − seña (como antes);
// - otra moneda: el total no se compara con la venta y la financiación no queda en revisión;
// - el reemplazo conserva la moneda del plan; la corrección de monto se rechaza entre monedas;
// - la moneda de la venta no cambia con plan; el monto sí, si el plan está en otra moneda;
// - pagos, saldos y cuotas vencidas van en la moneda del plan; la seña no se suma a ellos.
import { Prisma } from '../../src/generated/prisma';
import { createVenta, updateVenta } from '../../src/services/venta.service';
import { createReserva } from '../../src/services/reserva.service';
import { createPlanPagoInicial, getPagosContextByVentaId, registrarPagoEnVenta } from '../../src/services/pago.service';
import { evaluarBaseFinanciacion } from '../../src/services/pago.shared';
import { reemplazarPlanPagoVigente } from '../../src/services/pagoPlanReemplazo.service';
import { corregirMontoVenta } from '../../src/services/pagoCorreccionMonto.service';
import { getReporteCuotasVencidas } from '../../src/services/reporte.service';
import { createPlanPagoSchema } from '../../src/validations/pago.validation';
import { crearLote, crearPersona, prisma, resetDb } from './support/db';

const ADMIN = { role: 'ADMINISTRADOR' } as const;
const DIA = 86_400_000;
let n = 0;
const sig = () => ++n;

async function ventaDirecta(moneda: 'ARS' | 'USD', monto: number) {
    const lote = await crearLote();
    const comprador = await crearPersona();
    const venta = await createVenta({
        loteId: lote.id, compradorId: comprador.id, numero: `MP-${sig()}`, fechaVenta: new Date().toISOString(),
        monto, tipoPago: 'CUOTAS', moneda,
    } as any);
    return venta.id as number;
}

/** Venta desde una reserva con seña, en la moneda de la reserva. */
async function ventaConSena(moneda: 'ARS' | 'USD', monto: number, sena: number) {
    const lote = await crearLote();
    const cliente = await crearPersona();
    await createReserva({
        fechaReserva: new Date().toISOString(), loteId: lote.id, clienteId: cliente.id, numero: `MR-${sig()}`,
        fechaFinReserva: new Date(Date.now() + 15 * DIA).toISOString(), ofertaInicial: monto, sena, moneda,
    } as any, ADMIN);
    const venta = await createVenta({
        loteId: lote.id, compradorId: cliente.id, numero: `MV-${sig()}`, fechaVenta: new Date().toISOString(),
        monto, tipoPago: 'CUOTAS',
    } as any);
    return venta.id as number;
}

const cuotas = (montos: number[]) => montos.map((m, i) => ({
    numeroCuota: i + 1, tipoCuota: 'CUOTA', montoOriginal: m,
    fechaVencimiento: new Date(Date.now() + (i + 1) * 30 * DIA).toISOString(),
}));

const planPayload = (montos: number[], moneda?: 'ARS' | 'USD') => ({
    nombre: 'Plan', tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: montos.length,
    montoTotalPlanificado: montos.reduce((a, b) => a + b, 0), fechaInicio: new Date().toISOString(),
    ...(moneda ? { moneda } : {}), cuotas: cuotas(montos),
}) as any;

const base = async (ventaId: number) => {
    const v = await prisma.venta.findUniqueOrThrow({ where: { id: ventaId } });
    return evaluarBaseFinanciacion(prisma, ventaId, v.monto, v.moneda);
};

beforeEach(async () => {
    await resetDb();
});

afterAll(async () => {
    await prisma.$disconnect();
});

describe('alta del plan inicial', () => {
    test('misma moneda: el total tiene que ser monto − seña (400 si no), como antes', async () => {
        const ventaId = await ventaConSena('USD', 10000, 1000);
        await expect(createPlanPagoInicial(ventaId, planPayload([5000, 5000], 'USD'))).rejects.toMatchObject({ statusCode: 400 });
        expect(await prisma.planPago.count({ where: { ventaId } })).toBe(0);
        const plan: any = await createPlanPagoInicial(ventaId, planPayload([4500, 4500], 'USD'));
        expect([plan.moneda, new Prisma.Decimal(plan.montoTotalPlanificado).toFixed(2)]).toEqual(['USD', '9000.00']);
        expect((await base(ventaId)).coherente).toBe(true);
    });

    test('otra moneda: se crea sin comparar contra el monto ni la seña, y la financiación no queda en revisión', async () => {
        const ventaId = await ventaConSena('USD', 10000, 1000);
        const plan: any = await createPlanPagoInicial(ventaId, planPayload([6000000, 6000000], 'ARS'));
        expect([plan.moneda, new Prisma.Decimal(plan.montoTotalPlanificado).toFixed(2)]).toEqual(['ARS', '12000000.00']);
        expect(await base(ventaId)).toMatchObject({ coherente: true, causa: null });
        // La venta sigue en su moneda y con su monto: no se convierte nada.
        const v = await prisma.venta.findUniqueOrThrow({ where: { id: ventaId } });
        expect([v.moneda, v.monto.toFixed(2)]).toEqual(['USD', '10000.00']);
    });

    // Las reglas propias del plan (cuotas que suman el total, importes > 0, fechas) las valida el contrato
    // de la ruta (`createPlanPagoSchema`, 400) antes del service, con cualquier moneda.
    test('otra moneda: las reglas propias del plan se siguen validando (cuotas que no suman el total)', () => {
        const valido = createPlanPagoSchema.safeParse(planPayload([6000000, 6000000], 'ARS'));
        const noSuma = createPlanPagoSchema.safeParse({ ...planPayload([6000000, 6000000], 'ARS'), montoTotalPlanificado: 12000001 });
        const cuotaCero = createPlanPagoSchema.safeParse(planPayload([12000000, 0], 'ARS'));
        expect([valido.success, noSuma.success, cuotaCero.success]).toEqual([true, false, false]);
    });
});

describe('versiones del plan', () => {
    test('el reemplazo conserva la moneda del plan (no la de la venta); pedir otra → 409', async () => {
        const ventaId = await ventaDirecta('USD', 10000);
        const v1: any = await createPlanPagoInicial(ventaId, planPayload([6000000, 6000000], 'ARS'));
        const reemplazo = (moneda?: string) => reemplazarPlanPagoVigente(ventaId, {
            nombre: 'Plan v2', tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: 3, fechaInicio: new Date().toISOString(),
            cuotas: cuotas([4000000, 4000000, 4000000]), planVigenteEsperadoId: v1.id, origen: 'CORRECCION',
            motivo: 'Cambia la cantidad de cuotas', ...(moneda ? { moneda } : {}),
        } as any);
        await expect(reemplazo('USD')).rejects.toMatchObject({ statusCode: 409 });
        const r = await reemplazo();
        expect([r.planNuevo.moneda, r.monedaAplicada, r.versionNueva]).toEqual(['ARS', 'ARS', 2]);
        expect(await base(ventaId)).toMatchObject({ coherente: true, causa: null });
    });

    test('versiones del plan en monedas distintas entre sí → MONEDA_PLANES_DISTINTAS', async () => {
        const ventaId = await ventaDirecta('USD', 10000);
        const v1: any = await createPlanPagoInicial(ventaId, planPayload([5000, 5000], 'USD'));
        await reemplazarPlanPagoVigente(ventaId, {
            nombre: 'Plan v2', tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: 1, fechaInicio: new Date().toISOString(),
            cuotas: cuotas([10000]), planVigenteEsperadoId: v1.id, origen: 'CORRECCION', motivo: 'Una sola cuota',
        } as any);
        // Dato inconsistente: ninguna operación cambia la moneda de una versión.
        await prisma.planPago.updateMany({ where: { ventaId, version: 2 }, data: { moneda: 'ARS' } });
        expect((await base(ventaId)).causa).toBe('MONEDA_PLANES_DISTINTAS');
    });

    test('corrección de monto con el plan en otra moneda → 409 con el motivo, sin cambios', async () => {
        const ventaId = await ventaDirecta('USD', 10000);
        const v1: any = await createPlanPagoInicial(ventaId, planPayload([6000000, 6000000], 'ARS'));
        const ctx: any = await getPagosContextByVentaId(ventaId);
        expect(ctx.planificacion.correccionMonto).toEqual({
            habilitada: false,
            motivoNoHabilitada: expect.stringContaining('El plan está en ARS y la venta en USD'),
        });
        await expect(corregirMontoVenta(ventaId, {
            nombre: 'Plan v2', tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: 1, fechaInicio: new Date().toISOString(),
            cuotas: cuotas([11000]), montoEsperado: 10000, montoNuevo: 11000, planVigenteEsperadoId: v1.id, motivo: 'Monto mal cargado',
        } as any)).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining('El plan está en ARS y la venta en USD') });
        const v = await prisma.venta.findUniqueOrThrow({ where: { id: ventaId } });
        expect([v.monto.toFixed(2), await prisma.planPago.count({ where: { ventaId } })]).toEqual(['10000.00', 1]);
    });

    test('corrección de monto con el plan en la moneda de la venta: igual que antes', async () => {
        const ventaId = await ventaDirecta('USD', 10000);
        const v1: any = await createPlanPagoInicial(ventaId, planPayload([5000, 5000]));
        const r = await corregirMontoVenta(ventaId, {
            nombre: 'Plan v2', tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: 1, fechaInicio: new Date().toISOString(),
            cuotas: cuotas([11000]), montoEsperado: 10000, montoNuevo: 11000, planVigenteEsperadoId: v1.id, motivo: 'Monto mal cargado',
        } as any);
        expect([r.planNuevo.moneda, r.correccion.capitalNuevo]).toEqual(['USD', 11000]);
    });
});

describe('edición de la venta con plan', () => {
    test.each([['en la misma moneda', 'USD'], ['en otra moneda', 'ARS']] as const)(
        'con un plan %s no se cambia la moneda de la venta (409)', async (_c, monedaPlan) => {
            const ventaId = await ventaDirecta('USD', 10000);
            await createPlanPagoInicial(ventaId, planPayload(monedaPlan === 'USD' ? [10000] : [12000000], monedaPlan));
            await expect(updateVenta(ventaId, { moneda: 'ARS', monto: 12000000 } as any)).rejects.toMatchObject({ statusCode: 409 });
            expect((await prisma.venta.findUniqueOrThrow({ where: { id: ventaId } })).moneda).toBe('USD');
        });

    test('monto: bloqueado con plan en la moneda de la venta; editable con plan en otra moneda', async () => {
        const misma = await ventaDirecta('USD', 10000);
        await createPlanPagoInicial(misma, planPayload([10000]));
        await expect(updateVenta(misma, { monto: 11000 } as any)).rejects.toMatchObject({ statusCode: 409 });

        const otra = await ventaDirecta('USD', 10000);
        await createPlanPagoInicial(otra, planPayload([12000000], 'ARS'));
        const v: any = await updateVenta(otra, { monto: 11000 } as any);
        expect(new Prisma.Decimal(v.monto).toFixed(2)).toBe('11000.00');
        // El plan no cambia y la financiación sigue coherente: no se compara entre monedas.
        expect(await base(otra)).toMatchObject({ coherente: true });
    });
});

describe('pagos, saldos y cuotas vencidas en la moneda del plan', () => {
    test('contexto de pagos: el resumen va en la moneda del plan y la seña no se suma', async () => {
        const ventaId = await ventaConSena('USD', 10000, 1000);
        await createPlanPagoInicial(ventaId, planPayload([6000000, 6000000], 'ARS'));
        const ctx0: any = await getPagosContextByVentaId(ventaId);
        const cuota = ctx0.cuotas[0];
        await registrarPagoEnVenta(ventaId, {
            cuotaId: cuota.id, fechaPago: new Date().toISOString(), monto: 1000000, medioPago: 'EFECTIVO',
        });
        const ctx: any = await getPagosContextByVentaId(ventaId);
        expect(ctx.venta.moneda).toBe('USD');
        expect(ctx.planVigente.moneda).toBe('ARS');
        expect(ctx.planificacion.requiereRevision).toBe(false);
        // 1.000.000 ARS pagados; la seña (1.000 USD) no se mezcla.
        expect(ctx.resumen).toMatchObject({ montoTotalPagado: 1000000, saldoPendienteTotal: 11000000, montoTotalPlanificado: 12000000 });
        const sena = ctx.pagos.find((p: any) => p.esPagoPrevioReserva);
        expect([sena.monto, sena.moneda]).toEqual([1000, 'USD']);
    });

    test('misma moneda: la seña se sigue sumando al pagado, como antes', async () => {
        const ventaId = await ventaConSena('USD', 10000, 1000);
        await createPlanPagoInicial(ventaId, planPayload([4500, 4500], 'USD'));
        const ctx: any = await getPagosContextByVentaId(ventaId);
        expect(ctx.resumen).toMatchObject({ montoTotalPagado: 1000, saldoPendienteTotal: 9000, montoTotalPlanificado: 10000 });
    });

    test('cuotas vencidas: una venta en USD con plan en ARS aparece en ARS, no en USD', async () => {
        const ventaId = await ventaDirecta('USD', 10000);
        const plan: any = await createPlanPagoInicial(ventaId, planPayload([6000000, 6000000], 'ARS'));
        const vencida = plan.cuotas[0];
        await prisma.cuotaPlanPago.update({ where: { id: vencida.id }, data: { fechaVencimiento: new Date(Date.now() - 10 * DIA) } });
        const ars = await getReporteCuotasVencidas({ moneda: 'ARS' });
        const usd = await getReporteCuotasVencidas({ moneda: 'USD' });
        expect(ars.filas.map((f) => f.cuotaId)).toEqual([vencida.id]);
        expect(usd.filas).toEqual([]);
    });
});
