// Precisión monetaria (#401, AI-064). PostgreSQL real, services reales y los schemas Zod de las rutas.
//
// Los importes se persisten en Decimal(12,2). El pago y el recargo calculaban el pagado y el saldo de la
// cuota sumando números de JavaScript: con ciertos importes con centavos, un pago que completa la cuota
// dejaba un saldo de 1e-12 (no 0), la cuota quedaba en PAGO_PARCIAL con saldo persistido 0,00 y sin
// fecha de pago completo, y el contexto la contaba como pendiente. Los importes son los que arma el
// generador de cronogramas del frontend (100.000 en 3 cuotas → 33.333,33; 1.000 en 7 → 142,86).
import { Prisma } from '../../src/generated/prisma';
import { createVenta } from '../../src/services/venta.service';
import { createReserva } from '../../src/services/reserva.service';
import {
    aplicarRecargoManualEnVenta, corregirMontoVenta, createPlanPagoInicial, getPagosContextByVentaId, reemplazarPlanPagoVigente,
    registrarPagoEnVenta,
} from '../../src/services/pago.service';
import { evaluarBaseFinanciacion } from '../../src/services/pago.shared';
import {
    aplicarRecargoSchema, corregirMontoVentaSchema, createPlanPagoSchema, reemplazarPlanPagoSchema, registrarPagoSchema,
} from '../../src/validations/pago.validation';
import { crearLote, crearPersona, prisma, resetDb } from './support/db';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const DIA = 24 * 60 * 60 * 1000;
const MES = 30 * DIA;
const ADMIN = { role: 'ADMINISTRADOR' };

let secuencia = 0;
const siguiente = () => ++secuencia;

async function venta(monto: string, sena?: string) {
    const lote = await crearLote();
    await prisma.lote.update({ where: { id: lote.id }, data: { precio: D(monto) } });
    const cliente = await crearPersona();
    if (sena !== undefined) {
        await createReserva({ moneda: 'ARS',
            fechaReserva: new Date().toISOString(), loteId: lote.id, clienteId: cliente.id, numero: `R-${siguiente()}`,
            fechaFinReserva: new Date(Date.now() + 15 * DIA).toISOString(), ofertaInicial: Number(monto), sena: Number(sena),
        }, ADMIN);
    }
    const v = await createVenta({ moneda: 'ARS',
        loteId: lote.id, compradorId: cliente.id, numero: `V-${siguiente()}`, fechaVenta: new Date().toISOString(),
        monto: Number(monto), tipoPago: 'CUOTAS',
    } as any);
    return v.id;
}

function cronograma(montos: string[], vencidas: boolean) {
    const desde = vencidas ? Date.now() - (montos.length + 1) * MES : Date.now();
    return {
        cantidadCuotas: montos.length,
        fechaInicio: new Date(desde).toISOString(),
        cuotas: montos.map((m, i) => ({
            numeroCuota: i + 1, tipoCuota: 'CUOTA', fechaVencimiento: new Date(desde + (i + 1) * MES).toISOString(), montoOriginal: Number(m),
        })),
    };
}

async function crearPlan(ventaId: number, total: string, montos: string[], vencidas = false) {
    await createPlanPagoInicial(ventaId, createPlanPagoSchema.parse({
        nombre: 'Plan inicial', tipoFinanciacion: 'CUOTAS_FIJAS', moneda: 'ARS', montoTotalPlanificado: Number(total),
        ...cronograma(montos, vencidas),
    }) as any);
    return prisma.planPago.findFirstOrThrow({ where: { ventaId, esVigente: true }, include: { cuotas: { orderBy: { numeroCuota: 'asc' } } } });
}

const pagar = (ventaId: number, cuotaId: number, monto: number) =>
    registrarPagoEnVenta(ventaId, registrarPagoSchema.parse({ cuotaId, fechaPago: new Date().toISOString(), monto, medioPago: 'EFECTIVO' }) as any);

const recargar = (ventaId: number, cuotaId: number, montoRecargo: number) =>
    aplicarRecargoManualEnVenta(ventaId, aplicarRecargoSchema.parse({ cuotaId, montoRecargo }) as any);

const cuota = (id: number) => prisma.cuotaPlanPago.findUniqueOrThrow({ where: { id } });

beforeEach(async () => {
    await resetDb();
});

afterAll(async () => {
    await prisma.$disconnect();
});

describe('pago que completa la cuota con importes con centavos (#401)', () => {
    test.each([
        ['100.000 en 3 cuotas: 0,02 + 33.333,31 sobre 33.333,33', '100000', ['33333.33', '33333.33', '33333.34'], [0.02, 33333.31]],
        ['1.000 en 7 cuotas: 0,01 + 142,85 sobre 142,86', '1000', ['142.86', '142.86', '142.86', '142.86', '142.86', '142.86', '142.84'], [0.01, 142.85]],
        ['cuota de 166,65 (la última de 1.000 en 6): 10,01 + 156,64', '166.65', ['166.65'], [10.01, 156.64]],
    ])('%s: la cuota queda Paga, con saldo 0 y fecha de pago completo', async (_nombre, total, montos, pagos) => {
        const ventaId = await venta(total);
        const plan = await crearPlan(ventaId, total, montos);
        const c = plan.cuotas[0];

        for (const monto of pagos) await pagar(ventaId, c.id, monto);

        const pagada = await cuota(c.id);
        expect(pagada.montoPagado.equals(pagada.montoTotalExigible)).toBe(true);
        expect(pagada.saldoPendiente.isZero()).toBe(true);
        expect(pagada.estadoCuota).toBe('PAGA');
        expect(pagada.fechaPagoCompleto).not.toBeNull();

        const ctx = await getPagosContextByVentaId(ventaId);
        expect(ctx.resumen.cuotasPagas).toBe(1);
        expect(ctx.resumen.cuotasPendientes).toBe(montos.length - 1);
        expect(ctx.cuotas[0].estadoCuota).toBe('PAGA');
        // Ningún dinero de más ni de menos: Σ pagos = exigible de la cuota.
        const sumaPagos = await prisma.pagoRegistrado.aggregate({ where: { ventaId }, _sum: { monto: true } });
        expect(D(sumaPagos._sum.monto!).equals(pagada.montoTotalExigible)).toBe(true);
    });

    test('venta de 0,78 en una cuota: 0,70 + 0,08 deja la cuota Paga y la venta en Pago completo', async () => {
        const ventaId = await venta('0.78');
        const plan = await crearPlan(ventaId, '0.78', ['0.78']);

        await pagar(ventaId, plan.cuotas[0].id, 0.7);
        const r = await pagar(ventaId, plan.cuotas[0].id, 0.08);

        expect(r.cuota.estadoCuota).toBe('PAGA');
        expect(r.resumen).toMatchObject({ montoTotalPagado: 0.78, saldoPendienteTotal: 0, cuotasPagas: 1, cuotasPendientes: 0, estadoCobro: 'PAGO_COMPLETO' });
        expect((await prisma.venta.findUniqueOrThrow({ where: { id: ventaId } })).estadoCobro).toBe('PAGO_COMPLETO');
    });

    test('pagos parciales que no completan la cuota la dejan en Pago parcial con el saldo exacto', async () => {
        const ventaId = await venta('10000');
        const plan = await crearPlan(ventaId, '10000', ['10000']);

        for (const monto of [1234.56, 2345.67, 3456.78]) await pagar(ventaId, plan.cuotas[0].id, monto);

        const parcial = await cuota(plan.cuotas[0].id);
        expect(parcial.montoPagado.toFixed(2)).toBe('7037.01');
        expect(parcial.saldoPendiente.toFixed(2)).toBe('2962.99');
        expect(parcial.estadoCuota).toBe('PAGO_PARCIAL');
        await expect(pagar(ventaId, plan.cuotas[0].id, 2963)).rejects.toMatchObject({ statusCode: 409 });

        await pagar(ventaId, plan.cuotas[0].id, 2962.99);
        expect((await cuota(plan.cuotas[0].id)).estadoCuota).toBe('PAGA');
    });
});

describe('recargos con centavos (#401)', () => {
    test('pago, recargos sucesivos y pago del resto: exigible exacto y la cuota queda Paga', async () => {
        const ventaId = await venta('2000');
        const plan = await crearPlan(ventaId, '2000', ['1000', '1000'], true);
        const c = plan.cuotas[0];

        await pagar(ventaId, c.id, 0.03);
        await recargar(ventaId, c.id, 57.15);
        let actual = await cuota(c.id);
        expect([actual.montoTotalExigible.toFixed(2), actual.saldoPendiente.toFixed(2), actual.estadoCuota]).toEqual(['1057.15', '1057.12', 'PAGO_PARCIAL']);

        await pagar(ventaId, c.id, 1057.12);
        actual = await cuota(c.id);
        expect(actual.montoPagado.toFixed(2)).toBe('1057.15');
        expect(actual.saldoPendiente.isZero()).toBe(true);
        expect(actual.estadoCuota).toBe('PAGA');
        expect(actual.fechaPagoCompleto).not.toBeNull();
    });
});

describe('conservación del saldo con centavos (guarda de D3.2A)', () => {
    test('seña, pagos y recargos con centavos y dos refinanciaciones: Σ pagos + seña + saldo = venta + recargos', async () => {
        const ventaId = await venta('100000', '1234.56');
        let plan = await crearPlan(ventaId, '98765.44', ['32921.81', '32921.81', '32921.82'], true);
        await pagar(ventaId, plan.cuotas[0].id, 1000.01);
        await recargar(ventaId, plan.cuotas[0].id, 333.33);

        for (const [pago, cuotas] of [[0.07, 7], [0, 3]] as const) {
            const ctx = await getPagosContextByVentaId(ventaId);
            const saldo = D(ctx.planificacion.saldoReemplazo!);
            const base = saldo.dividedBy(cuotas).toDecimalPlaces(2);
            const montos = Array.from({ length: cuotas }, (_, i) => (i === cuotas - 1 ? saldo.minus(base.times(cuotas - 1)) : base).toFixed(2));
            await reemplazarPlanPagoVigente(ventaId, reemplazarPlanPagoSchema.parse({
                nombre: 'Refinanciación', tipoFinanciacion: 'CUOTAS_FIJAS', ...cronograma(montos, false),
                planVigenteEsperadoId: plan.id, origen: 'REFINANCIACION', motivo: 'prueba #401',
            }) as any);
            plan = await prisma.planPago.findFirstOrThrow({ where: { ventaId, esVigente: true }, include: { cuotas: { orderBy: { numeroCuota: 'asc' } } } });
            if (pago > 0) await pagar(ventaId, plan.cuotas[0].id, pago);
        }

        const [pagos, recargos, saldo] = await Promise.all([
            prisma.pagoRegistrado.aggregate({ where: { ventaId }, _sum: { monto: true } }),
            prisma.cuotaPlanPago.aggregate({ where: { planPago: { ventaId } }, _sum: { montoRecargoManual: true } }),
            prisma.cuotaPlanPago.aggregate({ where: { planPago: { ventaId, esVigente: true } }, _sum: { saldoPendiente: true } }),
        ]);
        expect(D(pagos._sum.monto!).plus('1234.56').plus(saldo._sum.saldoPendiente!).toFixed(2))
            .toBe(D('100000').plus(recargos._sum.montoRecargoManual!).toFixed(2));
        const { moneda } = await prisma.venta.findUniqueOrThrow({ where: { id: ventaId } });
        expect((await evaluarBaseFinanciacion(prisma, ventaId, D('100000'), moneda)).coherente).toBe(true);
    });
});

// G1 (AI-064): igualdad monetaria exacta al centavo en el alta, el reemplazo, la corrección de monto y M3.
// La tolerancia anterior (0,01 sobre `number`) aceptaba o rechazaba una diferencia de un centavo según
// la magnitud del importe; ahora el resultado es el mismo para cualquier importe.
describe('igualdad monetaria exacta (#401, G1)', () => {
    const reemplazar = (ventaId: number, planId: number, montos: string[], vencidas = false) =>
        reemplazarPlanPagoVigente(ventaId, reemplazarPlanPagoSchema.parse({
            nombre: 'Refinanciación', tipoFinanciacion: 'CUOTAS_FIJAS', ...cronograma(montos, vencidas),
            planVigenteEsperadoId: planId, origen: 'REFINANCIACION', motivo: 'prueba #401',
        }) as any);
    const vigente = (ventaId: number) =>
        prisma.planPago.findFirstOrThrow({ where: { ventaId, esVigente: true }, include: { cuotas: { orderBy: { numeroCuota: 'asc' } } } });
    const causa = async (ventaId: number) => {
        const { monto, moneda } = await prisma.venta.findUniqueOrThrow({ where: { id: ventaId } });
        return (await evaluarBaseFinanciacion(prisma, ventaId, monto, moneda)).causa;
    };
    const cantidadPlanes = (ventaId: number) => prisma.planPago.count({ where: { ventaId } });

    test.each(['5', '33.33', '1000', '10000', '100000'])('plan inicial sobre una venta de %p: un centavo de más o de menos se rechaza', async (monto) => {
        for (const total of [D(monto).minus('0.01'), D(monto).plus('0.01')]) {
            const ventaId = await venta(monto);
            await expect(crearPlan(ventaId, total.toFixed(2), [total.toFixed(2)])).rejects.toMatchObject({ statusCode: 400 });
            expect(await cantidadPlanes(ventaId)).toBe(0);
        }
        const ventaId = await venta(monto);
        await crearPlan(ventaId, monto, [monto]);
        expect(await causa(ventaId)).toBeNull();
    });

    test.each([['1000', ['999.99'], false], ['1000', ['1000.00'], true], ['1000', ['1000.01'], false], ['10000', ['5000', '5000.01'], false], ['5', ['5.01'], false]] as const)(
        'capital %p con cuotas %p: aceptado = %p',
        async (monto, montos, aceptado) => {
            const ventaId = await venta(monto);
            const alta = crearPlan(ventaId, monto, [...montos]);
            if (aceptado) await expect(alta).resolves.toBeTruthy();
            else await expect(alta).rejects.toMatchObject({ issues: [expect.objectContaining({ message: expect.stringMatching(/no coincide con el monto esperado/) })] });
        },
    );

    test('la venta desde una reserva tiene exactamente el monto de la oferta', async () => {
        const lote = await crearLote();
        const cliente = await crearPersona();
        await createReserva({ moneda: 'ARS',
            fechaReserva: new Date().toISOString(), loteId: lote.id, clienteId: cliente.id, numero: `R-${siguiente()}`,
            fechaFinReserva: new Date(Date.now() + 15 * DIA).toISOString(), ofertaInicial: 1000,
        }, ADMIN);
        const datos = { loteId: lote.id, compradorId: cliente.id, numero: `V-${siguiente()}`, fechaVenta: new Date().toISOString(), tipoPago: 'CUOTAS' };
        for (const monto of [999.99, 1000.01]) {
            await expect(createVenta({ moneda: 'ARS', ...datos, monto } as any)).rejects.toMatchObject({ statusCode: 400 });
        }
        await expect(createVenta({ moneda: 'ARS', ...datos, monto: 1000 } as any)).resolves.toMatchObject({ monto: expect.anything() });
    });

    test('reemplazo preparado sobre un saldo que cambió en un centavo: 409 sin escrituras (AI-061)', async () => {
        const ventaId = await venta('1000');
        const plan = await crearPlan(ventaId, '1000', ['1000']);
        await pagar(ventaId, plan.cuotas[0].id, 0.01);

        await expect(reemplazar(ventaId, plan.id, ['1000.00'])).rejects.toMatchObject({
            statusCode: 409, message: 'La suma de las cuotas (1000.00) no coincide con el monto esperado (999.99): sobran 0.01',
        });
        expect(await cantidadPlanes(ventaId)).toBe(1);

        await reemplazar(ventaId, plan.id, ['333.33', '333.33', '333.33']);
        const nuevo = await vigente(ventaId);
        expect(nuevo.montoTotalPlanificado.toFixed(2)).toBe('999.99');
        expect(await causa(ventaId)).toBeNull();
    });

    test('corrección de monto con centavos: coherente; un registro que no encaja por un centavo requiere revisión', async () => {
        const ventaId = await venta('50000.50', '0.99');
        const plan = await crearPlan(ventaId, '49999.51', ['16666.50', '16666.50', '16666.51']);
        await corregirMontoVenta(ventaId, corregirMontoVentaSchema.parse({
            nombre: 'Corrección', tipoFinanciacion: 'CUOTAS_FIJAS', ...cronograma(['16666.79', '16666.79', '16666.80'], false),
            montoEsperado: 50000.5, montoNuevo: 50001.37, planVigenteEsperadoId: plan.id, motivo: 'monto mal cargado',
        }) as any);
        expect((await vigente(ventaId)).montoTotalPlanificado.toFixed(2)).toBe('50000.38');
        expect(await causa(ventaId)).toBeNull();

        await prisma.correccionMontoVenta.updateMany({ where: { ventaId }, data: { montoNuevo: D('50001.38') } });
        expect(await causa(ventaId)).toBe('CORRECCION_MONTO_INCONSISTENTE');
    });

    describe('M3 detecta diferencias reales de un centavo (datos escritos fuera de los services)', () => {
        test('plan inicial por venta − 0,01: PLAN_INICIAL_NO_COINCIDE y no admite pagos', async () => {
            const ventaId = await venta('1000');
            const plan = await crearPlan(ventaId, '1000', ['1000']);
            await prisma.planPago.update({ where: { id: plan.id }, data: { montoTotalPlanificado: D('999.99'), montoFinanciado: D('999.99') } });
            await prisma.cuotaPlanPago.update({ where: { id: plan.cuotas[0].id }, data: { montoOriginal: D('999.99'), montoTotalExigible: D('999.99'), saldoPendiente: D('999.99') } });

            expect(await causa(ventaId)).toBe('PLAN_INICIAL_NO_COINCIDE');
            await expect(pagar(ventaId, plan.cuotas[0].id, 100)).rejects.toMatchObject({ statusCode: 409 });
        });

        test('refinanciación por saldo + 0,01: REEMPLAZO_NO_CONSERVA_SALDO', async () => {
            const ventaId = await venta('1000');
            const plan = await crearPlan(ventaId, '1000', ['1000']);
            await pagar(ventaId, plan.cuotas[0].id, 100);
            await reemplazar(ventaId, plan.id, ['900.00']);
            const v2 = await vigente(ventaId);
            await prisma.planPago.update({ where: { id: v2.id }, data: { montoTotalPlanificado: D('900.01'), montoFinanciado: D('900.01') } });
            await prisma.cuotaPlanPago.update({ where: { id: v2.cuotas[0].id }, data: { montoOriginal: D('900.01'), montoTotalExigible: D('900.01'), saldoPendiente: D('900.01') } });

            expect(await causa(ventaId)).toBe('REEMPLAZO_NO_CONSERVA_SALDO');
        });

        test('cuotas que suman un centavo más que el importe del plan: CUOTAS_NO_COINCIDEN_CON_PLAN', async () => {
            const ventaId = await venta('1000');
            const plan = await crearPlan(ventaId, '1000', ['500', '500']);
            await prisma.cuotaPlanPago.update({ where: { id: plan.cuotas[1].id }, data: { montoOriginal: D('500.01'), montoTotalExigible: D('500.01'), saldoPendiente: D('500.01') } });

            expect(await causa(ventaId)).toBe('CUOTAS_NO_COINCIDEN_CON_PLAN');
            const ctx = await getPagosContextByVentaId(ventaId);
            expect(ctx.planificacion).toMatchObject({ requiereRevision: true, causaRevision: 'CUOTAS_NO_COINCIDEN_CON_PLAN' });
            await expect(pagar(ventaId, plan.cuotas[0].id, 100)).rejects.toMatchObject({ statusCode: 409 });
        });

        test('los recargos son un concepto adicional: no generan falsos positivos, tampoco al refinanciarlos', async () => {
            const ventaId = await venta('2000');
            const plan = await crearPlan(ventaId, '2000', ['1000', '1000'], true);
            await recargar(ventaId, plan.cuotas[0].id, 57.15);
            await recargar(ventaId, plan.cuotas[0].id, 0.1);
            await pagar(ventaId, plan.cuotas[0].id, 0.03);
            expect(await causa(ventaId)).toBeNull();

            await reemplazar(ventaId, plan.id, ['1028.61', '1028.61']);
            expect((await vigente(ventaId)).montoTotalPlanificado.toFixed(2)).toBe('2057.22');
            expect(await causa(ventaId)).toBeNull();
        });
    });

    test('una cadena completa sin origen ni motivo y con centavos sigue siendo coherente', async () => {
        const ventaId = await venta('1000');
        const plan = await crearPlan(ventaId, '1000', ['333.33', '333.33', '333.34']);
        await pagar(ventaId, plan.cuotas[0].id, 0.07);
        await reemplazar(ventaId, plan.id, ['499.96', '499.97']);
        const v2 = await vigente(ventaId);
        await prisma.planPago.update({ where: { id: v2.id }, data: { origen: null, motivo: null } });

        expect(await causa(ventaId)).toBeNull();
        await pagar(ventaId, v2.cuotas[0].id, 499.96);
        expect((await cuota(v2.cuotas[0].id)).estadoCuota).toBe('PAGA');
    });
});
