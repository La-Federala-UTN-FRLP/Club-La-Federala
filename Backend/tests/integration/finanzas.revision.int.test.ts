// Observaciones de la revisión de #434 (AI-063, M3). PostgreSQL real, migraciones completas, services
// reales y sin la restricción candidata `PlanPago_ventaId_vigente_key` (sigue fuera de la cadena).
//
// 1. Cadenas de financiación incompletas: sin versión 1 o con una versión faltante, la financiación
//    requiere revisión (CADENA_FINANCIACION_INCOMPLETA). Una venta sin planes y una cadena completa con
//    versiones históricas sin origen ni motivo no.
// 2. Más de un plan vigente: ninguna operación elige uno; requiere revisión (MULTIPLES_PLANES_VIGENTES)
//    y el contexto no presenta un saldo.
// 3. Contexto de pagos: una lectura concurrente con una corrección de monto o un reemplazo responde un
//    único estado confirmado. La coordinación es determinista (support/pausa.ts, sin sleeps): la lectura
//    queda detenida después de una consulta, la escritura confirma y recién entonces la lectura sigue.
//
// Las fallas de cadena y de multiplicidad se arman con escrituras directas: los services no las producen.
// Las detecciones para #315 son las mismas que AI-063 ("Limitaciones").
jest.mock('../../src/config/prisma', () => {
    const real = jest.requireActual('../../src/config/prisma').default;
    return { __esModule: true, default: jest.requireActual('./support/pausa').envolver(real) };
});

import { Prisma } from '../../src/generated/prisma';
import { createVenta } from '../../src/services/venta.service';
import { createReserva } from '../../src/services/reserva.service';
import {
    aplicarRecargoManualEnVenta, corregirMontoVenta, createPlanPagoInicial, getPagosContextByVentaId,
    reemplazarPlanPagoVigente, registrarPagoEnVenta,
} from '../../src/services/pago.service';
import { MENSAJE_FINANCIACION_REQUIERE_REVISION } from '../../src/services/pago.shared';
import { crearLote, crearPersona, prisma, resetDb, resultado } from './support/db';
import { desarmarPausa, pausarDespuesDe } from './support/pausa';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const DIA = 24 * 60 * 60 * 1000;
const MES = 30 * DIA;
const ADMIN = { role: 'ADMINISTRADOR' };
const GESTOR = { role: 'GESTOR', email: 'gestor@federala.test' };

let secuencia = 0;
const siguiente = () => ++secuencia;

const cronograma = (montos: string[], desde: number) => montos.map((monto, i) => ({
    numeroCuota: i + 1, tipoCuota: 'CUOTA', fechaVencimiento: new Date(desde + (i + 1) * MES).toISOString(), montoOriginal: Number(monto),
}));
const hace = (meses: number) => Date.now() - meses * MES;

const cuerpoPlan = (montos: string[], nombre: string, desde = Date.now()) => ({
    nombre, tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: montos.length, fechaInicio: new Date(desde).toISOString(),
    cuotas: cronograma(montos, desde),
});
const planInicial = (montos: string[], desde = Date.now()) => ({
    ...cuerpoPlan(montos, 'Plan inicial', desde), moneda: 'ARS',
    montoTotalPlanificado: montos.reduce((a, m) => a + Number(m), 0),
}) as any;
const reemplazo = (planVigenteEsperadoId: number, montos: string[], origen: 'CORRECCION' | 'REFINANCIACION') =>
    ({ ...cuerpoPlan(montos, 'Plan nuevo'), planVigenteEsperadoId, origen, motivo: 'Motivo de prueba' }) as any;
const correccionMonto = (montoEsperado: number, montoNuevo: number, planVigenteEsperadoId: number, montos: string[]) =>
    ({ ...cuerpoPlan(montos, 'Plan corregido'), montoEsperado, montoNuevo, planVigenteEsperadoId, motivo: 'Monto mal cargado' }) as any;

/** Venta de 10.000 con reserva consumida (seña 1.000), sin planes. */
async function ventaSinPlanes() {
    const lote = await crearLote();
    await prisma.lote.update({ where: { id: lote.id }, data: { precio: D(10000) } });
    const cliente = await crearPersona();
    await createReserva({ moneda: 'ARS',
        fechaReserva: new Date().toISOString(), loteId: lote.id, clienteId: cliente.id, numero: `R-${siguiente()}`,
        fechaFinReserva: new Date(Date.now() + 15 * DIA).toISOString(), ofertaInicial: 10000, sena: 1000,
    }, ADMIN);
    const venta = await createVenta({ moneda: 'ARS',
        loteId: lote.id, compradorId: cliente.id, numero: `V-${siguiente()}`, fechaVenta: new Date().toISOString(),
        monto: 10000, tipoPago: 'CUOTAS',
    } as any);
    return venta.id;
}

/** Venta de 10.000 (seña 1.000) con plan v1 de 9.000 en 2 cuotas vencidas, creado por el service. */
async function ventaConPlan() {
    const ventaId = await ventaSinPlanes();
    const plan = await createPlanPagoInicial(ventaId, planInicial(['4500.00', '4500.00'], hace(3)), GESTOR);
    return { ventaId, planId: plan!.id, cuotaId: plan!.cuotas[0].id };
}

/**
 * Plan escrito directamente (como una carga histórica o un script): 2 cuotas vencidas de 4.500.
 * Las versiones > 1 necesitan origen y motivo para pasar el trigger; `sinOrigen` los quita después
 * (permitido para filas históricas: el CHECK acepta origen NULL).
 */
async function planDirecto(ventaId: number, version: number, opciones: { vigente: boolean; sinOrigen?: boolean }) {
    const plan = await prisma.planPago.create({
        data: {
            ventaId, nombre: `v${version} directa`, estadoPlan: opciones.vigente ? 'VIGENTE' : 'REEMPLAZADO', esVigente: opciones.vigente,
            tipoFinanciacion: 'CUOTAS_FIJAS', moneda: 'ARS', cantidadCuotas: 2, montoTotalPlanificado: D(9000), montoFinanciado: D(9000),
            fechaInicio: new Date(hace(3)), version,
            ...(version > 1 ? { origen: 'REFINANCIACION', motivo: 'Carga directa' } : {}),
            cuotas: {
                create: [1, 2].map((n) => ({
                    numeroCuota: n, tipoCuota: 'CUOTA', fechaVencimiento: new Date(hace(3) + n * MES), montoOriginal: D(4500),
                    montoTotalExigible: D(4500), saldoPendiente: D(4500),
                })),
            },
        } as any,
        include: { cuotas: { orderBy: { numeroCuota: 'asc' } } },
    });
    if (opciones.sinOrigen) await prisma.planPago.update({ where: { id: plan.id }, data: { origen: null, motivo: null } });
    return plan;
}

const revision = async (ventaId: number) => {
    const { planificacion } = await getPagosContextByVentaId(ventaId);
    return { requiereRevision: planificacion.requiereRevision, causa: planificacion.causaRevision };
};

/** Foto completa de lo financiero de la venta, para comprobar que un rechazo no escribe nada. */
async function foto(ventaId: number) {
    const [venta, reserva, planes, cuotas, pagos, correcciones] = await Promise.all([
        prisma.venta.findUniqueOrThrow({ where: { id: ventaId } }),
        prisma.reserva.findUnique({ where: { ventaId } }),
        prisma.planPago.findMany({ where: { ventaId }, orderBy: { id: 'asc' } }),
        prisma.cuotaPlanPago.findMany({ where: { planPago: { ventaId } }, orderBy: { id: 'asc' } }),
        prisma.pagoRegistrado.findMany({ where: { ventaId }, orderBy: { id: 'asc' } }),
        prisma.correccionMontoVenta.findMany({ where: { ventaId }, orderBy: { id: 'asc' } }),
    ]);
    return { venta, reserva, planes, cuotas, pagos, correcciones };
}

const enRevision = { ok: false, error: expect.objectContaining({ statusCode: 409, message: MENSAJE_FINANCIACION_REQUIERE_REVISION }) };

/** Las cuatro escrituras financieras de M3 sobre el plan indicado: todas rechazadas, sin escrituras. */
async function escriturasRechazadas(ventaId: number, plan: { id: number; cuotas: Array<{ id: number }> }, causa: string) {
    const antes = await foto(ventaId);
    const intentos = {
        pago: await resultado(registrarPagoEnVenta(ventaId, { cuotaId: plan.cuotas[0].id, fechaPago: new Date().toISOString(), monto: 100, medioPago: 'EFECTIVO' })),
        recargo: await resultado(aplicarRecargoManualEnVenta(ventaId, { cuotaId: plan.cuotas[0].id, montoRecargo: 50 })),
        reemplazo: await resultado(reemplazarPlanPagoVigente(ventaId, reemplazo(plan.id, ['4500.00', '4500.00'], 'CORRECCION'), GESTOR)),
        correccionMonto: await resultado(corregirMontoVenta(ventaId, correccionMonto(10000, 11000, plan.id, ['10000.00']), GESTOR)),
    };
    expect(intentos).toEqual({ pago: enRevision, recargo: enRevision, reemplazo: enRevision, correccionMonto: enRevision });
    for (const r of Object.values(intentos)) expect(!r.ok && r.error.causa).toBe(causa);
    expect(await foto(ventaId)).toEqual(antes);
}

// Detección para #315 (AI-063, "Limitaciones"): las versiones son únicas por venta (@@unique), así que
// la cadena está completa si y solo si empieza en 1 y su máximo es la cantidad de versiones.
const DETECCION_CADENA_INCOMPLETA = Prisma.sql`
    SELECT "ventaId" FROM "PlanPago"
    GROUP BY "ventaId"
    HAVING min("version") <> 1 OR max("version") <> count(*)
    ORDER BY 1`;
const DETECCION_MULTIPLES_VIGENTES = Prisma.sql`
    SELECT "ventaId", count(*)::int AS "vigentes" FROM "PlanPago"
    WHERE "esVigente"
    GROUP BY "ventaId"
    HAVING count(*) > 1
    ORDER BY 1`;

beforeEach(async () => {
    desarmarPausa();
    await resetDb();
});

afterAll(async () => {
    await prisma.$disconnect();
});

test('la restricción candidata de un plan vigente por venta no está activa', async () => {
    const indices = await prisma.$queryRaw<Array<{ indexname: string }>>`
        SELECT indexname FROM pg_indexes
        WHERE indexname IN ('Reserva_loteId_vigente_key', 'Alquiler_loteId_activo_key', 'PlanPago_ventaId_vigente_key')`;
    expect(indices).toEqual([]);
});

describe('1 — cadenas de financiación incompletas', () => {
    test('sin versión 1: requiere revisión, la consulta sigue disponible y M3 rechaza las cuatro escrituras', async () => {
        const ventaId = await ventaSinPlanes();
        await planDirecto(ventaId, 2, { vigente: false });
        const v3 = await planDirecto(ventaId, 3, { vigente: true });

        const contexto = await getPagosContextByVentaId(ventaId);
        expect(contexto.planificacion).toMatchObject({ requiereRevision: true, causaRevision: 'CADENA_FINANCIACION_INCOMPLETA', montoPlanInicial: null });
        expect(contexto.planVigente?.id).toBe(v3.id);
        expect(contexto.planesHistoricos.map((p) => p.version)).toEqual([2]);
        expect(contexto.planificacion.correccionMonto.habilitada).toBe(false);

        await escriturasRechazadas(ventaId, v3, 'CADENA_FINANCIACION_INCOMPLETA');
    });

    test('con una versión faltante (v1 y v3, sin v2): requiere revisión y M3 rechaza las cuatro escrituras', async () => {
        const ventaId = await ventaSinPlanes();
        await planDirecto(ventaId, 1, { vigente: false });
        const v3 = await planDirecto(ventaId, 3, { vigente: true });

        expect(await revision(ventaId)).toEqual({ requiereRevision: true, causa: 'CADENA_FINANCIACION_INCOMPLETA' });
        await escriturasRechazadas(ventaId, v3, 'CADENA_FINANCIACION_INCOMPLETA');
    });

    test('el alta inicial no completa una cadena sin versión 1: 409 y ninguna versión creada', async () => {
        const ventaId = await ventaSinPlanes();
        await planDirecto(ventaId, 2, { vigente: false });
        const antes = await foto(ventaId);

        const alta = await resultado(createPlanPagoInicial(ventaId, planInicial(['4500.00', '4500.00']), GESTOR));
        expect(alta).toEqual(enRevision);
        expect(!alta.ok && alta.error.causa).toBe('CADENA_FINANCIACION_INCOMPLETA');
        expect(await foto(ventaId)).toEqual(antes);
    });

    test('una venta legítimamente sin planes no requiere revisión y admite el alta inicial', async () => {
        const ventaId = await ventaSinPlanes();
        expect(await revision(ventaId)).toEqual({ requiereRevision: false, causa: null });

        const plan = await createPlanPagoInicial(ventaId, planInicial(['4500.00', '4500.00']), GESTOR);
        expect(plan).toMatchObject({ version: 1, origen: 'INICIAL', esVigente: true });
        expect(await revision(ventaId)).toEqual({ requiereRevision: false, causa: null });
    });

    test('una cadena completa con versiones históricas sin origen ni motivo no requiere revisión y sigue operando', async () => {
        const { ventaId, planId, cuotaId } = await ventaConPlan();
        await registrarPagoEnVenta(ventaId, { cuotaId, fechaPago: new Date().toISOString(), monto: 1000, medioPago: 'EFECTIVO' });
        const v2 = await reemplazarPlanPagoVigente(ventaId, reemplazo(planId, ['4000.00', '4000.00'], 'REFINANCIACION'), GESTOR);
        // v2 queda como una versión histórica sin trazabilidad (anterior a la migración).
        await prisma.planPago.update({ where: { id: v2.planNuevo.id }, data: { origen: null, motivo: null } });
        const v3 = await reemplazarPlanPagoVigente(ventaId, reemplazo(v2.planNuevo.id, ['4000.00', '4000.00'], 'REFINANCIACION'), GESTOR);
        await prisma.planPago.update({ where: { id: v3.planNuevo.id }, data: { origen: null, motivo: null } });

        expect(await revision(ventaId)).toEqual({ requiereRevision: false, causa: null });
        const pago = await registrarPagoEnVenta(ventaId, {
            cuotaId: v3.cuotas[0].id, fechaPago: new Date().toISOString(), monto: 500, medioPago: 'EFECTIVO',
        });
        expect(pago.pago.monto).toBe(500);
        expect(await prisma.$queryRaw(DETECCION_CADENA_INCOMPLETA)).toEqual([]);
        expect(await prisma.$queryRaw(DETECCION_MULTIPLES_VIGENTES)).toEqual([]);
    });

    test('#315: la detección lista exactamente las cadenas sin v1 o con versiones faltantes', async () => {
        const sinV1 = await ventaSinPlanes();
        await planDirecto(sinV1, 2, { vigente: true });
        const conSalto = await ventaSinPlanes();
        await planDirecto(conSalto, 1, { vigente: false });
        await planDirecto(conSalto, 3, { vigente: true });
        await ventaSinPlanes();
        await ventaConPlan();

        expect(await prisma.$queryRaw(DETECCION_CADENA_INCOMPLETA)).toEqual([{ ventaId: sinV1 }, { ventaId: conSalto }]);
    });
});

describe('2 — más de un plan vigente', () => {
    async function dosVigentes() {
        const { ventaId, planId } = await ventaConPlan();
        const v1 = await prisma.planPago.findUniqueOrThrow({ where: { id: planId }, include: { cuotas: { orderBy: { numeroCuota: 'asc' } } } });
        const v2 = await planDirecto(ventaId, 2, { vigente: true });
        return { ventaId, v1, v2 };
    }

    test('requiere revisión: el contexto no elige un plan ni presenta un saldo; el historial muestra ambos', async () => {
        const { ventaId, v1, v2 } = await dosVigentes();

        const contexto = await getPagosContextByVentaId(ventaId);
        expect(contexto.planificacion).toMatchObject({
            requiereRevision: true, causaRevision: 'MULTIPLES_PLANES_VIGENTES', saldoReemplazo: null,
            pagosPlanVigente: null, recargosPlanVigente: null, montoPlanInicial: 9000,
            correccionMonto: { habilitada: false, motivoNoHabilitada: MENSAJE_FINANCIACION_REQUIERE_REVISION },
        });
        expect(contexto.planVigente).toBeNull();
        expect(contexto.cuotas).toEqual([]);
        expect(contexto.resumen).toMatchObject({ saldoPendienteTotal: null, montoTotalPlanificado: null, montoTotalPagado: 1000 });
        expect(contexto.planesHistoricos.map((p) => ({ id: p.id, version: p.version, esVigente: p.esVigente })))
            .toEqual([{ id: v2.id, version: 2, esVigente: true }, { id: v1.id, version: 1, esVigente: true }]);
        expect(contexto.planesHistoricos.every((p) => p.cuotas.length === 2)).toBe(true);
    });

    test('M3 rechaza pago, recargo, reemplazo y corrección de monto sobre cualquiera de los dos, sin escrituras', async () => {
        const { ventaId, v1, v2 } = await dosVigentes();
        await escriturasRechazadas(ventaId, v1, 'MULTIPLES_PLANES_VIGENTES');
        await escriturasRechazadas(ventaId, v2, 'MULTIPLES_PLANES_VIGENTES');
    });

    test('el alta inicial tampoco opera: 409 sin crear versiones', async () => {
        const { ventaId } = await dosVigentes();
        const antes = await foto(ventaId);
        const alta = await resultado(createPlanPagoInicial(ventaId, planInicial(['4500.00', '4500.00']), GESTOR));
        expect(alta).toMatchObject({ ok: false, error: { statusCode: 409 } });
        expect(await foto(ventaId)).toEqual(antes);
    });

    test('#315: la detección lista la venta con más de un plan vigente', async () => {
        const { ventaId } = await dosVigentes();
        await ventaConPlan();
        expect(await prisma.$queryRaw(DETECCION_MULTIPLES_VIGENTES)).toEqual([{ ventaId, vigentes: 2 }]);
    });
});

describe('3 — el contexto de pagos responde un único estado confirmado', () => {
    /** Respuesta comparable: fechas como texto. */
    const comparable = (contexto: unknown) => JSON.parse(JSON.stringify(contexto));

    test('lectura concurrente con una corrección de monto: la respuesta es la del estado anterior completo', async () => {
        const { ventaId, planId } = await ventaConPlan();
        const antes = comparable(await getPagosContextByVentaId(ventaId));

        // La lectura queda detenida después de leer la venta; la corrección confirma; la lectura sigue.
        const pausa = pausarDespuesDe({ modelo: 'venta', metodos: ['findUnique'], coincide: (a) => a?.where?.id === ventaId });
        const lectura = resultado(getPagosContextByVentaId(ventaId));
        await pausa.pausada;
        await corregirMontoVenta(ventaId, correccionMonto(10000, 11000, planId, ['10000.00']), GESTOR);
        pausa.continuar();
        const r = await lectura;

        expect(r.ok).toBe(true);
        expect(comparable(r.ok && r.value)).toEqual(antes);
        // Una lectura posterior ve la corrección completa y coherente.
        const despues = await getPagosContextByVentaId(ventaId);
        expect(despues.venta.monto).toBe(11000);
        expect(despues.planVigente?.version).toBe(2);
        expect(despues.planificacion).toMatchObject({ requiereRevision: false, causaRevision: null });
        expect(despues.correccionesMonto).toHaveLength(1);
    });

    test('lectura concurrente con un reemplazo de plan: la respuesta es la del estado anterior completo', async () => {
        const { ventaId, planId, cuotaId } = await ventaConPlan();
        await registrarPagoEnVenta(ventaId, { cuotaId, fechaPago: new Date().toISOString(), monto: 1000, medioPago: 'EFECTIVO' });
        const antes = comparable(await getPagosContextByVentaId(ventaId));

        // Detenida después de leer el plan vigente (v1); el reemplazo confirma v2; la lectura sigue.
        const pausa = pausarDespuesDe({
            modelo: 'planPago', metodos: ['findFirst', 'findMany'], coincide: (a) => a?.where?.ventaId === ventaId && a?.where?.esVigente === true,
        });
        const lectura = resultado(getPagosContextByVentaId(ventaId));
        await pausa.pausada;
        await reemplazarPlanPagoVigente(ventaId, reemplazo(planId, ['4000.00', '4000.00'], 'REFINANCIACION'), GESTOR);
        pausa.continuar();
        const r = await lectura;

        expect(r.ok).toBe(true);
        expect(comparable(r.ok && r.value)).toEqual(antes);
        const despues = await getPagosContextByVentaId(ventaId);
        expect(despues.planVigente?.version).toBe(2);
        expect(despues.planesHistoricos.map((p) => p.version)).toEqual([1]);
        expect(despues.planificacion).toMatchObject({ requiereRevision: false, causaRevision: null });
    });
});
