// Coherencia financiera (D3.2A: #400, R-14, R-08, #315). PostgreSQL real y services reales.
// Los casos A–G de AI-063 usan importes a escala 1:1000 ($10.000.000 → 10000).
//
// Conceptos que se comparan (ver AI-063):
// - saldo del plan vigente: Σ saldoPendiente de sus cuotas (incluye recargos, descuenta los pagos imputados a él);
// - saldo que refinancia un reemplazo: Σ exigible − Σ pagos del plan vigente (pagoPlanReemplazo.service);
// - monto planificado del resumen: Σ pagos registrados + seña de la reserva consumida + saldo pendiente.
// Con la semántica vigente, sin recargos: Σ pagos de la venta + seña + saldo del plan vigente = monto de la venta.
import { Prisma } from '../../src/generated/prisma';
import { createVenta, updateVenta } from '../../src/services/venta.service';
import { createReserva, updateReserva } from '../../src/services/reserva.service';
import {
    aplicarRecargoManualEnVenta, createPlanPagoInicial, getPagosContextByVentaId, reemplazarPlanPagoVigente,
    registrarPagoEnVenta,
} from '../../src/services/pago.service';
import { MENSAJE_FINANCIACION_REQUIERE_REVISION } from '../../src/services/pago.shared';
import { MENSAJE_RESERVA_CONSUMIDA_PROTEGIDA } from '../../src/services/reserva.service';
import { getReporteCuotasVencidas } from '../../src/services/reporte.service';
import { crearLote, crearPersona, prisma, resetDb, resultado } from './support/db';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const DIA = 24 * 60 * 60 * 1000;
const MES = 30 * DIA;
const ADMIN = { role: 'ADMINISTRADOR' };
const GESTOR = { role: 'GESTOR', email: 'gestor@federala.test' };

let secuencia = 0;
const siguiente = () => ++secuencia;

/** Cuotas mensuales; con `vencidas` empiezan en el pasado para admitir recargos. */
const inicio = (cuotas: number, vencidas: boolean) => (vencidas ? Date.now() - (cuotas + 1) * MES : Date.now());

function cronograma(montos: string[], vencidas = false) {
    const desde = inicio(montos.length, vencidas);
    return montos.map((monto, i) => ({
        numeroCuota: i + 1, tipoCuota: 'CUOTA', fechaVencimiento: new Date(desde + (i + 1) * MES).toISOString(),
        montoOriginal: Number(monto),
    }));
}

const suma = (montos: string[]) => montos.reduce((a, m) => a.plus(m), D(0)).toNumber();

function planInicial(montos: string[], vencidas = false) {
    return {
        nombre: 'Plan inicial', tipoFinanciacion: 'CUOTAS_FIJAS', moneda: 'ARS', cantidadCuotas: montos.length,
        montoTotalPlanificado: suma(montos), fechaInicio: new Date(inicio(montos.length, vencidas)).toISOString(),
        cuotas: cronograma(montos, vencidas),
    } as any;
}

function reemplazo(
    planVigenteEsperadoId: number, montos: string[], vencidas = false, nombre = 'Plan refinanciado', origen = 'REFINANCIACION',
) {
    return {
        nombre, tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: montos.length,
        fechaInicio: new Date(inicio(montos.length, vencidas)).toISOString(), cuotas: cronograma(montos, vencidas),
        planVigenteEsperadoId, origen, motivo: `${nombre} (prueba)`,
    } as any;
}

/** Venta directa (sin reserva). */
async function ventaDirecta(monto: string) {
    const lote = await crearLote();
    await prisma.lote.update({ where: { id: lote.id }, data: { precio: D(monto) } });
    const comprador = await crearPersona();
    const venta = await createVenta({ moneda: 'ARS',
        loteId: lote.id, compradorId: comprador.id, numero: `V-${siguiente()}`, fechaVenta: new Date().toISOString(),
        monto: Number(monto), tipoPago: 'CUOTAS',
    } as any);
    return venta.id;
}

/** Venta que consume una reserva ACTIVA con la oferta inicial como monto y la seña indicada. */
async function ventaDesdeReserva(monto: string, sena: number | undefined) {
    const lote = await crearLote();
    await prisma.lote.update({ where: { id: lote.id }, data: { precio: D(monto) } });
    const cliente = await crearPersona();
    const reserva = await createReserva({ moneda: 'ARS',
        fechaReserva: new Date().toISOString(), loteId: lote.id, clienteId: cliente.id, numero: `R-${siguiente()}`,
        fechaFinReserva: new Date(Date.now() + 15 * DIA).toISOString(), ofertaInicial: Number(monto),
        ...(sena !== undefined ? { sena } : {}),
    }, ADMIN);
    const venta = await createVenta({ moneda: 'ARS',
        loteId: lote.id, compradorId: cliente.id, numero: `V-${siguiente()}`, fechaVenta: new Date().toISOString(),
        monto: Number(monto), tipoPago: 'CUOTAS',
    } as any);
    return { ventaId: venta.id, reservaId: reserva.id, clienteId: cliente.id };
}

const pagar = (ventaId: number, cuotaId: number, monto: number) =>
    registrarPagoEnVenta(ventaId, { cuotaId, fechaPago: new Date().toISOString(), monto, medioPago: 'EFECTIVO' });

/**
 * Pago registrado antes de M3 (AI-063) sobre una financiación que hoy requiere revisión: el service ya
 * no lo admite, así que se escribe como quedó en la base (pago + cuota actualizada).
 */
async function pagoHistorico(ventaId: number, cuotaId: number, monto: number) {
    const cuota = await prisma.cuotaPlanPago.findUniqueOrThrow({ where: { id: cuotaId } });
    const pagado = cuota.montoPagado.plus(monto);
    const saldo = cuota.montoTotalExigible.minus(pagado);
    await prisma.pagoRegistrado.create({
        data: { ventaId, planPagoId: cuota.planPagoId, cuotaId, fechaPago: new Date(), monto: D(monto), medioPago: 'EFECTIVO' },
    });
    await prisma.cuotaPlanPago.update({
        where: { id: cuotaId },
        data: { montoPagado: pagado, saldoPendiente: saldo, estadoCuota: saldo.isZero() ? 'PAGA' : 'PAGO_PARCIAL' },
    });
}

const recargar = (ventaId: number, cuotaId: number, montoRecargo: number) =>
    aplicarRecargoManualEnVenta(ventaId, { cuotaId, montoRecargo });

const cuotasDe = (planPagoId: number) =>
    prisma.cuotaPlanPago.findMany({ where: { planPagoId }, orderBy: { numeroCuota: 'asc' } });

const estadoCobro = async (ventaId: number) => (await prisma.venta.findUniqueOrThrow({ where: { id: ventaId } })).estadoCobro;

/** Foto completa de lo financiero de la venta, para comprobar que un rechazo no escribe nada. */
async function foto(ventaId: number) {
    const [venta, planes, cuotas, pagos] = await Promise.all([
        prisma.venta.findUniqueOrThrow({ where: { id: ventaId } }),
        prisma.planPago.findMany({ where: { ventaId }, orderBy: { id: 'asc' } }),
        prisma.cuotaPlanPago.findMany({ where: { planPago: { ventaId } }, orderBy: { id: 'asc' } }),
        prisma.pagoRegistrado.findMany({ where: { ventaId }, orderBy: { id: 'asc' } }),
    ]);
    return { venta, planes, cuotas, pagos };
}

/** Plan v1 que incluye la seña en el cronograma (anterior a 412166c). Se inserta directamente: ninguna operación vigente lo produce. */
async function planHeredadoConSena(ventaId: number, montos: string[]) {
    return prisma.planPago.create({
        data: {
            ventaId, nombre: 'Plan heredado', estadoPlan: 'VIGENTE', tipoFinanciacion: 'CUOTAS_FIJAS', moneda: 'ARS',
            cantidadCuotas: montos.length, montoTotalPlanificado: D(suma(montos)), montoFinanciado: D(suma(montos)),
            fechaInicio: new Date(), version: 1, esVigente: true,
            cuotas: { create: cronograma(montos).map((c) => ({
                numeroCuota: c.numeroCuota, tipoCuota: 'CUOTA', fechaVencimiento: new Date(c.fechaVencimiento),
                montoOriginal: D(c.montoOriginal), montoRecargoManual: D('0'), montoTotalExigible: D(c.montoOriginal),
                montoPagado: D('0'), saldoPendiente: D(c.montoOriginal), estadoCuota: 'PENDIENTE',
            })) },
        },
        include: { cuotas: { orderBy: { numeroCuota: 'asc' } } },
    });
}

const cuotasVencidasDe = async (ventaId: number) =>
    (await getReporteCuotasVencidas({ moneda: 'ARS' } as any)).filas.filter((f) => f.ventaId === ventaId);

beforeEach(async () => {
    await resetDb();
});

afterAll(async () => {
    await prisma.$disconnect();
});

describe('R-14 — corrección versionada de un plan (reemplazo sin pagos)', () => {
    test('Caso A: plan v1 de 9.000 sin pagos corregido a 3 cuotas: v1 queda como historial, v2 vigente por 9.000', async () => {
        const { ventaId } = await ventaDesdeReserva('10000.00', 1000);
        const v1 = await createPlanPagoInicial(ventaId, planInicial(['4500.00', '4500.00']));
        const cuotasV1 = await cuotasDe(v1!.id);

        const r = await reemplazarPlanPagoVigente(
            ventaId, reemplazo(v1!.id, ['3000.00', '3000.00', '3000.00'], false, 'Plan corregido'), GESTOR,
        );

        expect(r).toMatchObject({ saldoPendienteRealUsado: 9000, versionAnterior: 1, versionNueva: 2, monedaAplicada: 'ARS' });
        const planes = await prisma.planPago.findMany({ where: { ventaId }, orderBy: { version: 'asc' } });
        expect(planes.map((p) => [p.version, p.estadoPlan, p.esVigente, p.montoTotalPlanificado.toFixed(2)])).toEqual([
            [1, 'REEMPLAZADO', false, '9000.00'],
            [2, 'VIGENTE', true, '9000.00'],
        ]);
        // El responsable sale de la identidad autenticada; el plan anterior conserva sus cuotas y su id.
        expect(planes[1].createdBy).toBe(GESTOR.email);
        expect(await cuotasDe(v1!.id)).toEqual(cuotasV1);
        expect((await cuotasDe(r.planNuevo.id)).map((c) => c.montoOriginal.toFixed(2))).toEqual(['3000.00', '3000.00', '3000.00']);
        expect(await prisma.pagoRegistrado.count({ where: { ventaId } })).toBe(0);

        const ctx = await getPagosContextByVentaId(ventaId);
        // Deuda exigible 9.000 (solo v2); pagado = seña de la reserva; v1 visible solo como historial.
        expect(ctx.resumen).toMatchObject({ montoTotalPagado: 1000, saldoPendienteTotal: 9000, montoTotalPlanificado: 10000 });
        expect(ctx.planificacion).toMatchObject({ saldoReemplazo: 9000, pagosPlanVigente: 0, recargosPlanVigente: 0, requiereRevision: false });
        expect(ctx.planesHistoricos.map((p) => [p.version, p.estadoPlan])).toEqual([[1, 'REEMPLAZADO']]);
        // Sin pagos registrados en ningún plan sigue PENDIENTE: la seña no interviene (RN-008).
        expect(await estadoCobro(ventaId)).toBe('PENDIENTE');
    });

    test('Caso B: los recargos de un plan sin pagos se refinancian (9.300) y no se pueden perdonar con la corrección', async () => {
        const ventaId = await ventaDirecta('9000.00');
        const v1 = await createPlanPagoInicial(ventaId, planInicial(['4500.00', '4500.00'], true));
        await recargar(ventaId, v1!.cuotas[0].id, 300);
        expect((await cuotasVencidasDe(ventaId)).map((f) => f.saldoPendiente)).toEqual(['4800.00', '4500.00']);
        const ctx0 = await getPagosContextByVentaId(ventaId);
        expect(ctx0.planificacion).toMatchObject({ saldoReemplazo: 9300, recargosPlanVigente: 300, pagosPlanVigente: 0 });

        // Corregir al capital sin el recargo no se acepta: el cronograma debe sumar el saldo exigible.
        const antes = await foto(ventaId);
        const perdon = await resultado(reemplazarPlanPagoVigente(ventaId, reemplazo(v1!.id, ['9000.00'])));
        expect(perdon).toMatchObject({ ok: false, error: { statusCode: 409 } });
        expect(await foto(ventaId)).toEqual(antes);

        const r = await reemplazarPlanPagoVigente(ventaId, reemplazo(v1!.id, ['4650.00', '4650.00']));
        expect(r.saldoPendienteRealUsado).toBe(9300);

        // El recargo queda registrado en la cuota histórica y no se cuenta dos veces.
        const [c1] = await cuotasDe(v1!.id);
        expect(c1).toMatchObject({ montoRecargoManual: D('300'), montoTotalExigible: D('4800'), saldoPendiente: D('4800') });
        const ctx = await getPagosContextByVentaId(ventaId);
        expect(ctx.resumen).toMatchObject({ saldoPendienteTotal: 9300, montoTotalPlanificado: 9300, cuotasVencidas: 0 });
        expect(ctx.planificacion).toMatchObject({ saldoReemplazo: 9300, recargosPlanVigente: 0 });
        // Cuotas vencidas: las de v1 dejan de ser exigibles; v2 vence en el futuro.
        expect(await cuotasVencidasDe(ventaId)).toEqual([]);
    });

    test('Caso B (reporte): con v2 vencida, el reporte muestra solo las cuotas de v2 y no duplica los 300', async () => {
        const ventaId = await ventaDirecta('9000.00');
        const v1 = await createPlanPagoInicial(ventaId, planInicial(['4500.00', '4500.00'], true));
        await recargar(ventaId, v1!.cuotas[0].id, 300);
        const r = await reemplazarPlanPagoVigente(ventaId, reemplazo(v1!.id, ['9300.00'], true));

        const filas = await cuotasVencidasDe(ventaId);

        expect(filas.map((f) => [f.cuotaId, f.saldoPendiente])).toEqual([[r.cuotas[0].id, '9300.00']]);
    });

    test('Caso C y E: reemplazos sucesivos sin pagos en el plan vigente financian 6.000, no el capital original', async () => {
        const { ventaId } = await ventaDesdeReserva('10000.00', 1000);
        const v1 = await createPlanPagoInicial(ventaId, planInicial(['4500.00', '4500.00']));
        await pagar(ventaId, v1!.cuotas[0].id, 3000);
        const v2 = await reemplazarPlanPagoVigente(ventaId, reemplazo(v1!.id, ['3000.00', '3000.00']));
        expect(v2.saldoPendienteRealUsado).toBe(6000);

        // v2 no tiene pagos, pero la venta sí (en v1): el reemplazo sigue permitido y parte de 6.000.
        const ctx0 = await getPagosContextByVentaId(ventaId);
        expect(ctx0.planificacion).toMatchObject({ saldoReemplazo: 6000, pagosPlanVigente: 0, requiereRevision: false });
        const v3 = await reemplazarPlanPagoVigente(ventaId, reemplazo(v2.planNuevo.id, ['2000.00', '2000.00', '2000.00']));

        expect(v3).toMatchObject({ saldoPendienteRealUsado: 6000, versionNueva: 3 });
        const pagos = await prisma.pagoRegistrado.findMany({ where: { ventaId } });
        expect(pagos.map((p) => [p.planPagoId, p.monto.toFixed(2)])).toEqual([[v1!.id, '3000.00']]);
        const ctx = await getPagosContextByVentaId(ventaId);
        // 3.000 pagados + 1.000 de seña + 6.000 pendientes = monto de la venta; la seña no se descuenta otra vez.
        expect(ctx.resumen).toMatchObject({ montoTotalPagado: 4000, saldoPendienteTotal: 6000, montoTotalPlanificado: 10000 });
        expect(ctx.planesHistoricos.map((p) => [p.version, p.montoTotalPlanificado])).toEqual([[2, 6000], [1, 9000]]);
        expect(await estadoCobro(ventaId)).toBe('EN_CURSO');
    });
});

describe('estado de cobro con varios planes (AI-061, pendiente de D3.1)', () => {
    test('un recargo sobre el plan nuevo antes de su primer pago no vuelve la venta a PENDIENTE', async () => {
        // Plan inicial de 10.000, pagos por 4.000, reemplazo por 6.000 sin pagos todavía.
        const ventaId = await ventaDirecta('10000.00');
        const v1 = await createPlanPagoInicial(ventaId, planInicial(['5000.00', '5000.00'], true));
        await pagar(ventaId, v1!.cuotas[0].id, 4000);
        expect(await estadoCobro(ventaId)).toBe('EN_CURSO');

        const r = await reemplazarPlanPagoVigente(ventaId, reemplazo(v1!.id, ['3000.00', '3000.00'], true));
        expect(r.saldoPendienteRealUsado).toBe(6000);
        expect(await estadoCobro(ventaId)).toBe('EN_CURSO');
        const pagosV1 = await prisma.pagoRegistrado.findMany({ where: { planPagoId: v1!.id } });
        expect(pagosV1.map((p) => p.monto.toFixed(2))).toEqual(['4000.00']);

        const [c1, c2] = await cuotasDe(r.planNuevo.id);
        await recargar(ventaId, c1.id, 200);
        expect(await estadoCobro(ventaId)).toBe('EN_CURSO');

        await pagar(ventaId, c1.id, 1000);
        expect(await estadoCobro(ventaId)).toBe('EN_CURSO');
        await pagar(ventaId, c1.id, 2200);
        await pagar(ventaId, c2.id, 3000);
        expect(await estadoCobro(ventaId)).toBe('PAGO_COMPLETO');

        // Historial intacto y deuda conservada: 4.000 (v1) + 6.200 (v2 con recargo) = 10.000 + 200 de recargo.
        expect((await prisma.pagoRegistrado.findMany({ where: { planPagoId: v1!.id } })).map((p) => p.monto.toFixed(2))).toEqual(['4000.00']);
        const total = (await prisma.pagoRegistrado.findMany({ where: { ventaId } })).reduce((a, p) => a.plus(p.monto), D(0));
        expect(total.toFixed(2)).toBe('10200.00');
        expect((await prisma.planPago.findUniqueOrThrow({ where: { id: v1!.id } })).estadoPlan).toBe('REEMPLAZADO');
    });

    test('con dos reemplazos, el recargo sobre el tercer plan también cuenta los pagos de los planes anteriores', async () => {
        const ventaId = await ventaDirecta('9000.00');
        const v1 = await createPlanPagoInicial(ventaId, planInicial(['3000.00', '3000.00', '3000.00'], true));
        await pagar(ventaId, v1!.cuotas[0].id, 1000);
        const r2 = await reemplazarPlanPagoVigente(ventaId, reemplazo(v1!.id, ['4000.00', '4000.00'], true));
        await pagar(ventaId, r2.cuotas[0].id, 500);
        const r3 = await reemplazarPlanPagoVigente(ventaId, reemplazo(r2.planNuevo.id, ['7500.00'], true));
        expect(r3.versionNueva).toBe(3);
        expect(await estadoCobro(ventaId)).toBe('EN_CURSO');

        await recargar(ventaId, r3.cuotas[0].id, 100);

        expect(await estadoCobro(ventaId)).toBe('EN_CURSO');
    });

    test('sin pagos en ningún plan, el recargo sigue dejando la venta en PENDIENTE', async () => {
        const ventaId = await ventaDirecta('9000.00');
        const v1 = await createPlanPagoInicial(ventaId, planInicial(['4500.00', '4500.00'], true));

        await recargar(ventaId, v1!.cuotas[0].id, 100);

        expect(await estadoCobro(ventaId)).toBe('PENDIENTE');
    });

    test('la edición manual se conserva hasta la próxima operación que recalcula, que considera todos los pagos', async () => {
        const ventaId = await ventaDirecta('10000.00');
        const v1 = await createPlanPagoInicial(ventaId, planInicial(['5000.00', '5000.00'], true));
        await pagar(ventaId, v1!.cuotas[0].id, 4000);
        const r = await reemplazarPlanPagoVigente(ventaId, reemplazo(v1!.id, ['6000.00'], true));

        await updateVenta(ventaId, { estadoCobro: 'PAGO_COMPLETO' } as any);
        expect(await estadoCobro(ventaId)).toBe('PAGO_COMPLETO');
        const saldoAntes = (await cuotasDe(r.planNuevo.id)).map((c) => c.saldoPendiente.toFixed(2));
        expect(saldoAntes).toEqual(['6000.00']);

        await recargar(ventaId, r.cuotas[0].id, 100);

        expect(await estadoCobro(ventaId)).toBe('EN_CURSO');
    });
});

describe('saldo mostrado y saldo que refinancia el reemplazo (R-08)', () => {
    test('venta sin reserva: el saldo del resumen es el que usa el reemplazo', async () => {
        const ventaId = await ventaDirecta('9000.00');
        const v1 = await createPlanPagoInicial(ventaId, planInicial(['4500.00', '4500.00']));
        await pagar(ventaId, v1!.cuotas[0].id, 1500);

        const ctx = await getPagosContextByVentaId(ventaId);

        expect(ctx.resumen).toMatchObject({ montoTotalPagado: 1500, saldoPendienteTotal: 7500, montoTotalPlanificado: 9000 });
        expect(ctx.planificacion).toMatchObject({ montoSenaReserva: 0, saldoAPlanificar: 9000, saldoReemplazo: 7500 });
        const r = await reemplazarPlanPagoVigente(ventaId, reemplazo(v1!.id, ['7500.00']));
        expect(r.saldoPendienteRealUsado).toBe(7500);
    });

    test('venta con seña: el plan inicial descuenta la seña una sola vez y el reemplazo usa el saldo mostrado', async () => {
        const { ventaId } = await ventaDesdeReserva('10000.00', 1000);
        const ctx0 = await getPagosContextByVentaId(ventaId);
        expect(ctx0.planificacion).toMatchObject({ montoVenta: 10000, montoSenaReserva: 1000, saldoAPlanificar: 9000, saldoReemplazo: null });

        const v1 = await createPlanPagoInicial(ventaId, planInicial(['4500.00', '4500.00']));
        await pagar(ventaId, v1!.cuotas[0].id, 2000);
        const ctx = await getPagosContextByVentaId(ventaId);

        // Pagado = 2.000 + 1.000 de seña; saldo = 9.000 − 2.000. Planificado = monto de la venta.
        expect(ctx.resumen).toMatchObject({ montoTotalPagado: 3000, saldoPendienteTotal: 7000, montoTotalPlanificado: 10000 });
        expect(ctx.planificacion.saldoReemplazo).toBe(7000);
        const r = await reemplazarPlanPagoVigente(ventaId, reemplazo(v1!.id, ['3500.00', '3500.00']));
        expect(r.saldoPendienteRealUsado).toBe(7000);
    });

    test('venta desde una reserva sin seña: el plan cubre el monto completo', async () => {
        const { ventaId } = await ventaDesdeReserva('8000.00', undefined);
        const ctx = await getPagosContextByVentaId(ventaId);
        expect(ctx.planificacion).toMatchObject({ montoSenaReserva: 0, saldoAPlanificar: 8000 });
        expect((await resultado(createPlanPagoInicial(ventaId, planInicial(['7000.00'])))).ok).toBe(false);
        expect((await resultado(createPlanPagoInicial(ventaId, planInicial(['4000.00', '4000.00'])))).ok).toBe(true);
    });

    test('un plan de reemplazo cuyo total coincide con el monto de la venta no descuenta la seña otra vez', async () => {
        // Venta de 10.000 con seña de 1.000: plan v1 de 9.000. Pago de 500 y recargo de 1.500 sobre la
        // cuota 1: el saldo real queda en 10.000 y el reemplazo lo refinancia en un plan v2 de 10.000.
        const { ventaId } = await ventaDesdeReserva('10000.00', 1000);
        const v1 = await createPlanPagoInicial(ventaId, planInicial(['4500.00', '4500.00'], true));
        await pagar(ventaId, v1!.cuotas[0].id, 500);
        await recargar(ventaId, v1!.cuotas[0].id, 1500);
        const r = await reemplazarPlanPagoVigente(ventaId, reemplazo(v1!.id, ['10000.00']));
        expect(r.saldoPendienteRealUsado).toBe(10000);

        const ctx = await getPagosContextByVentaId(ventaId);

        // El saldo pendiente es el del plan vigente: el reemplazo no incluye la seña, que se pagó con la reserva.
        expect(ctx.resumen.saldoPendienteTotal).toBe(10000);
        expect(ctx.planificacion.saldoReemplazo).toBe(10000);
        // Planificado = 500 + 1.000 de seña + 10.000 = monto de la venta + 1.500 de recargo.
        expect(ctx.resumen.montoTotalPlanificado).toBe(11500);
    });

    test('Caso G: plan heredado con la seña incluida: se detecta, se consulta y el reemplazo se bloquea en el backend', async () => {
        // Antes de 412166c (I8 bloque 2) el plan inicial se validaba contra el monto bruto de la venta.
        const { ventaId } = await ventaDesdeReserva('10000.00', 1000);
        const plan = await planHeredadoConSena(ventaId, ['5000.00', '5000.00']);
        await pagoHistorico(ventaId, plan.cuotas[0].id, 2000);

        const ctx = await getPagosContextByVentaId(ventaId);

        // La consulta sigue disponible. El resumen supone que la seña está dentro del cronograma
        // (8.000 − 1.000); el reemplazo refinanciaría el saldo de las cuotas (8.000).
        expect(ctx.resumen.saldoPendienteTotal).toBe(7000);
        expect(ctx.planificacion).toMatchObject({ saldoReemplazo: 8000, requiereRevision: true, montoPlanInicial: 10000 });
        expect(ctx.pagos.map((p) => p.monto)).toEqual(expect.arrayContaining([2000, 1000]));
        // Ni el saldo del resumen ni el de las cuotas se aceptan: no hay escrituras.
        const antes = await foto(ventaId);
        for (const montos of [['7000.00'], ['8000.00']]) {
            const r = await resultado(reemplazarPlanPagoVigente(ventaId, reemplazo(plan.id, montos)));
            expect(r).toMatchObject({ ok: false, error: { statusCode: 409, message: MENSAJE_FINANCIACION_REQUIERE_REVISION } });
        }
        expect(await foto(ventaId)).toEqual(antes);
    });
});

// Detección de solo lectura para #315 (AI-063). No concilia ni modifica nada: lista los casos para
// revisarlos uno por uno.
const DETECCION_PLAN_INICIAL_CON_SENA = Prisma.sql`
    SELECT v."id" AS "ventaId", p."id" AS "planId"
    FROM "PlanPago" p
    JOIN "Venta" v ON v."id" = p."ventaId"
    JOIN "Reserva" r ON r."ventaId" = v."id"
    LEFT JOIN LATERAL (
        SELECT c."montoAnterior" FROM "CorreccionMontoVenta" c WHERE c."ventaId" = v."id" ORDER BY c."versionNueva" LIMIT 1
    ) primera ON true
    WHERE p."version" = 1 AND r."sena" > 0
      AND abs(p."montoTotalPlanificado" - coalesce(primera."montoAnterior", v."monto")) <= 0.01
    ORDER BY v."id"`;

const DETECCION_PLAN_INICIAL_SIN_CIERRE = Prisma.sql`
    SELECT v."id" AS "ventaId", p."id" AS "planId"
    FROM "PlanPago" p
    JOIN "Venta" v ON v."id" = p."ventaId"
    LEFT JOIN "Reserva" r ON r."ventaId" = v."id"
    LEFT JOIN LATERAL (
        SELECT c."montoAnterior" FROM "CorreccionMontoVenta" c WHERE c."ventaId" = v."id" ORDER BY c."versionNueva" LIMIT 1
    ) primera ON true
    WHERE p."version" = 1
      AND abs(p."montoTotalPlanificado" + coalesce(r."sena", 0) - coalesce(primera."montoAnterior", v."monto")) > 0.01
      AND NOT (coalesce(r."sena", 0) > 0 AND abs(p."montoTotalPlanificado" - coalesce(primera."montoAnterior", v."monto")) <= 0.01)
    ORDER BY v."id"`;

describe('#315 — detección de planes iniciales que no cierran con venta − seña', () => {
    test('encuentra el plan heredado con la seña incluida y el plan cuya seña se editó después, no los coherentes', async () => {
        const coherente = await ventaDesdeReserva('10000.00', 1000);
        await createPlanPagoInicial(coherente.ventaId, planInicial(['4500.00', '4500.00']));
        const directa = await ventaDirecta('6000.00');
        await createPlanPagoInicial(directa, planInicial(['6000.00']));

        const heredado = await ventaDesdeReserva('10000.00', 1000);
        const planHeredado = await planHeredadoConSena(heredado.ventaId, ['10000.00']);
        // También si el plan heredado ya se reemplazó (antes de AI-063 el reemplazo no lo impedía).
        const reemplazado = await ventaDesdeReserva('10000.00', 1000);
        const planReemplazado = await planHeredadoConSena(reemplazado.ventaId, ['10000.00']);
        await prisma.planPago.update({ where: { id: planReemplazado.id }, data: { esVigente: false, estadoPlan: 'REEMPLAZADO' } });
        await prisma.planPago.create({
            data: {
                ventaId: reemplazado.ventaId, nombre: 'Reemplazo heredado', estadoPlan: 'VIGENTE', tipoFinanciacion: 'CONTADO', moneda: 'ARS',
                cantidadCuotas: 1, montoTotalPlanificado: D(10000), montoFinanciado: D(10000), fechaInicio: new Date(), version: 2,
                esVigente: true, origen: 'REFINANCIACION', motivo: 'Reemplazo heredado (prueba)',
            },
        });

        // Antes de AI-063 la seña de una reserva consumida se podía editar después del plan (R-08). Hoy
        // `updateReserva` lo rechaza: el dato heredado se construye directamente.
        const senaEditada = await ventaDesdeReserva('10000.00', 1000);
        const planSenaEditada = await createPlanPagoInicial(senaEditada.ventaId, planInicial(['9000.00']));
        await prisma.reserva.update({ where: { id: senaEditada.reservaId }, data: { sena: D('2500') } });

        expect(await prisma.$queryRaw(DETECCION_PLAN_INICIAL_CON_SENA)).toEqual([
            { ventaId: heredado.ventaId, planId: planHeredado.id },
            { ventaId: reemplazado.ventaId, planId: planReemplazado.id },
        ]);
        expect(await prisma.$queryRaw(DETECCION_PLAN_INICIAL_SIN_CIERRE))
            .toEqual([{ ventaId: senaEditada.ventaId, planId: planSenaEditada!.id }]);

        // El backend marca los dos para revisión y bloquea su reemplazo, aunque en el de la seña editada
        // los dos saldos coinciden (9.000): la comparación visual no alcanzaba para detectarlo.
        const ctxSena = await getPagosContextByVentaId(senaEditada.ventaId);
        expect(ctxSena.resumen.saldoPendienteTotal).toBe(ctxSena.planificacion.saldoReemplazo);
        const revision = async (ventaId: number) => (await getPagosContextByVentaId(ventaId)).planificacion.requiereRevision;
        expect(await revision(heredado.ventaId)).toBe(true);
        expect(await revision(reemplazado.ventaId)).toBe(true);
        expect(await revision(senaEditada.ventaId)).toBe(true);
        expect(await revision(coherente.ventaId)).toBe(false);
        expect(await revision(directa)).toBe(false);
        const r = await resultado(reemplazarPlanPagoVigente(senaEditada.ventaId, reemplazo(planSenaEditada!.id, ['9000.00'])));
        expect(r).toMatchObject({ ok: false, error: { statusCode: 409, message: MENSAJE_FINANCIACION_REQUIERE_REVISION } });
    });
});

describe('Caso F — reserva consumida: condiciones protegidas (AI-063, R-02)', () => {
    async function ventaConPlan() {
        const datos = await ventaDesdeReserva('10000.00', 1000);
        const plan = await createPlanPagoInicial(datos.ventaId, planInicial(['4500.00', '4500.00']));
        await pagar(datos.ventaId, plan!.cuotas[0].id, 2000);
        return datos;
    }

    test.each([
        ['la seña', () => ({ sena: 2500 })],
        ['el cliente', () => ({ clienteId: undefined as unknown as number })],
    ])('cambiar %s se rechaza con 409 sin tocar reserva, venta, plan ni resumen', async (_campo, body) => {
        const { ventaId, reservaId } = await ventaConPlan();
        const otroCliente = await crearPersona();
        const cambio = { numero: 'R-ADMIN', ...body() };
        if ('clienteId' in cambio) cambio.clienteId = otroCliente.id;
        const reservaAntes = await prisma.reserva.findUniqueOrThrow({ where: { id: reservaId } });
        const antes = await foto(ventaId);
        const ctxAntes = await getPagosContextByVentaId(ventaId);

        const r = await resultado(updateReserva(reservaId, cambio as any, ADMIN));

        expect(r).toMatchObject({ ok: false, error: { status: 409, message: MENSAJE_RESERVA_CONSUMIDA_PROTEGIDA } });
        // Rechazo completo: tampoco se aplicó el número que venía en el mismo pedido.
        expect(await prisma.reserva.findUniqueOrThrow({ where: { id: reservaId } })).toEqual(reservaAntes);
        expect(await foto(ventaId)).toEqual(antes);
        expect(await getPagosContextByVentaId(ventaId)).toEqual(ctxAntes);
    });

    test('reenviar los mismos valores no es un cambio: se actualiza solo el número; la venta cancelada no reabre la edición', async () => {
        const { ventaId, reservaId, clienteId } = await ventaConPlan();
        const reserva = await prisma.reserva.findUniqueOrThrow({ where: { id: reservaId } });

        const r = await updateReserva(reservaId, {
            numero: 'R-ADMIN', sena: 1000, clienteId, estado: reserva.estado,
            fechaReserva: reserva.fechaReserva.toISOString(), fechaFinReserva: reserva.fechaFinReserva.toISOString(),
        } as any, ADMIN);

        expect(r.numero).toBe('R-ADMIN');
        const despues = await prisma.reserva.findUniqueOrThrow({ where: { id: reservaId } });
        expect(despues).toEqual({ ...reserva, numero: 'R-ADMIN', updatedAt: despues.updatedAt });

        await updateVenta(ventaId, { estado: 'CANCELADA', fechaCancelacion: new Date().toISOString(), motivoCancelacion: 'Desistió' } as any);
        const tarde = await resultado(updateReserva(reservaId, { sena: 0 } as any, ADMIN));
        expect(tarde).toMatchObject({ ok: false, error: { status: 409 } });
        expect((await prisma.reserva.findUniqueOrThrow({ where: { id: reservaId } })).sena?.toFixed(2)).toBe('1000.00');
    });
});

