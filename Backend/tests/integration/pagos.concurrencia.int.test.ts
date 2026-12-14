// Integridad y concurrencia financiera (#399). PostgreSQL real y services reales.
//
// Las carreras se fuerzan sin sleeps: una transacción retiene un lock sobre la fila de la venta
// (retenerLock), las operaciones quedan esperando (esperarBloqueados) y al liberarlo continúan en
// orden de llegada. Cada escenario verifica además los datos persistidos: pagos, cuotas, planes,
// versiones y la conservación de la deuda.
//
// Conservación de la deuda (semántica vigente, ver AI-061): el plan inicial se arma sobre
// venta − seña (acá sin reserva, así que sobre el monto de la venta) y el reemplazo refinancia el
// saldo real del plan vigente (Σ exigible − Σ pagos del plan). Sin recargos, en todo momento:
//   Σ pagos registrados de la venta + Σ saldo pendiente de las cuotas del plan vigente = monto de la venta
import { Prisma } from '../../src/generated/prisma';
import { createVenta, updateVenta } from '../../src/services/venta.service';
import {
    MENSAJE_MONTO_VENTA_CAMBIO, aplicarRecargoManualEnVenta, createPlanPagoInicial, reemplazarPlanPagoVigente, registrarPagoEnVenta,
} from '../../src/services/pago.service';
import { crearLote, crearPersona, esperarBloqueados, prisma, resetDb, resultado, retenerLock } from './support/db';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const MES = 30 * 24 * 60 * 60 * 1000;
const MONTO_VENTA = '9000.00';

let secuencia = 0;
const siguiente = () => ++secuencia;

function cronograma(montos: string[], desde = Date.now()) {
    return montos.map((monto, i) => ({
        numeroCuota: i + 1,
        tipoCuota: 'CUOTA',
        fechaVencimiento: new Date(desde + (i + 1) * MES).toISOString(),
        montoOriginal: Number(monto),
    }));
}

function payloadPlanInicial(total: string, montos: string[]) {
    return {
        nombre: 'Plan inicial', tipoFinanciacion: 'CUOTAS_FIJAS', moneda: 'ARS', cantidadCuotas: montos.length,
        montoTotalPlanificado: Number(total), fechaInicio: new Date().toISOString(), cuotas: cronograma(montos),
    };
}

function payloadReemplazo(planVigenteEsperadoId: number, montos: string[]) {
    return {
        nombre: 'Plan refinanciado', tipoFinanciacion: 'CUOTAS_FIJAS' as const, cantidadCuotas: montos.length,
        fechaInicio: new Date().toISOString(), cuotas: cronograma(montos) as any, planVigenteEsperadoId,
        origen: 'REFINANCIACION', motivo: 'Refinanciación del saldo',
    } as any;
}

async function ventaSinPlan(monto = MONTO_VENTA) {
    const lote = await crearLote();
    await prisma.lote.update({ where: { id: lote.id }, data: { precio: D(monto) } });
    const comprador = await crearPersona();
    const venta = await createVenta({ moneda: 'ARS',
        loteId: lote.id, compradorId: comprador.id, numero: `V-${siguiente()}`,
        fechaVenta: new Date().toISOString(), monto: Number(monto), tipoPago: 'CUOTAS',
    } as any);
    return venta.id;
}

/** Venta de 9000 con plan v1 de 3 × 3000 y un pago de 1000 sobre la cuota 1 (saldo real 8000). */
async function ventaConPagoInicial() {
    const ventaId = await ventaSinPlan();
    const plan = await createPlanPagoInicial(ventaId, payloadPlanInicial(MONTO_VENTA, ['3000.00', '3000.00', '3000.00']) as any);
    const cuota1 = plan!.cuotas[0];
    await pagar(ventaId, cuota1.id, 1000);
    return { ventaId, planId: plan!.id, cuota1Id: cuota1.id };
}

const pagar = (ventaId: number, cuotaId: number, monto: number) =>
    registrarPagoEnVenta(ventaId, { cuotaId, fechaPago: new Date().toISOString(), monto, medioPago: 'EFECTIVO' });

/** Lock exclusivo sobre la fila de la venta, como el de otra transacción que la está modificando. */
const bloquearVenta = (ventaId: number) => (tx: typeof prisma) =>
    tx.$queryRaw`SELECT "id" FROM "Venta" WHERE "id" = ${ventaId} FOR UPDATE`;

/**
 * Espera a que la operación quede bloqueada (hay `n` backends esperando un lock) o a que termine
 * sin bloquearse. Lo segundo pasa cuando el código no toma el lock que se está reteniendo.
 */
async function esperarQueSeBloqueeOTermine(p: Promise<unknown>, n: number): Promise<'bloqueada' | 'terminada'> {
    let terminada = false;
    p.then(() => { terminada = true; }, () => { terminada = true; });
    for (let i = 0; i < 5000; i++) {
        if (terminada) return 'terminada';
        const [{ bloqueados }] = await prisma.$queryRaw<Array<{ bloqueados: bigint }>>`
            SELECT count(*) AS bloqueados FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`;
        if (Number(bloqueados) >= n) return 'bloqueada';
    }
    throw new Error(`La operación no se bloqueó ni terminó (${n})`);
}

async function estadoFinanciero(ventaId: number) {
    const [venta, planes, pagos] = await Promise.all([
        prisma.venta.findUniqueOrThrow({ where: { id: ventaId } }),
        prisma.planPago.findMany({ where: { ventaId }, orderBy: { version: 'asc' }, include: { cuotas: { orderBy: { numeroCuota: 'asc' } } } }),
        prisma.pagoRegistrado.findMany({ where: { ventaId }, orderBy: { id: 'asc' } }),
    ]);
    const vigentes = planes.filter((p) => p.esVigente);
    const vigente = vigentes[0];
    const sumaPagos = pagos.reduce((acc, p) => acc.plus(p.monto), D(0));
    const saldoVigente = (vigente?.cuotas ?? []).reduce((acc, c) => acc.plus(c.saldoPendiente), D(0));
    return { venta, planes, pagos, vigentes, vigente, sumaPagos, saldoVigente };
}

/** Invariantes que valen gane quien gane. */
async function verificarConservacion(ventaId: number) {
    const f = await estadoFinanciero(ventaId);
    expect(f.vigentes).toHaveLength(1);
    expect(f.planes.map((p) => p.version)).toEqual(f.planes.map((_, i) => i + 1));
    expect(f.planes.filter((p) => !p.esVigente).every((p) => p.estadoPlan === 'REEMPLAZADO')).toBe(true);
    // Deuda conservada: ni pagos omitidos del saldo refinanciado ni deuda eliminada.
    expect(f.sumaPagos.plus(f.saldoVigente).toFixed(2)).toBe(D(f.venta.monto).toFixed(2));
    // El plan vigente se creó por el importe que realmente debía financiarse.
    expect(f.vigente.cuotas.reduce((acc, c) => acc.plus(c.montoOriginal), D(0)).toFixed(2))
        .toBe(D(f.vigente.montoTotalPlanificado).toFixed(2));
    // Cada cuota refleja exactamente los pagos imputados a ella.
    for (const plan of f.planes) {
        for (const c of plan.cuotas) {
            const pagosCuota = f.pagos.filter((p) => p.cuotaId === c.id);
            expect(pagosCuota.every((p) => p.planPagoId === plan.id)).toBe(true);
            expect(D(c.montoPagado).toFixed(2)).toBe(pagosCuota.reduce((a, p) => a.plus(p.monto), D(0)).toFixed(2));
            expect(D(c.saldoPendiente).toFixed(2)).toBe(D(c.montoTotalExigible).minus(c.montoPagado).toFixed(2));
        }
    }
    // Ningún pago quedó imputado a un plan después de que se lo reemplazó.
    for (const plan of f.planes.filter((p) => !p.esVigente)) {
        const posteriores = f.pagos.filter((p) => p.planPagoId === plan.id && plan.updateAt && p.createdAt > plan.updateAt);
        expect(posteriores).toEqual([]);
    }
    return f;
}

const MENSAJE_PLAN_REEMPLAZADO = 'El plan de pagos fue reemplazado mientras se registraba el pago. El pago no se registró: actualizá la página y revisá el plan vigente.';
const MENSAJE_PLAN_CAMBIO = 'El plan de pagos ya no es el que se estaba reemplazando: otra operación lo modificó. Actualizá la página y revisá el plan vigente antes de volver a intentarlo.';
const MENSAJE_CANCELADA_SIN_PLANES = 'No se pueden crear ni reemplazar planes de pago sobre una venta cancelada';
const MENSAJE_MONTO_CON_PLAN = 'No se puede modificar el monto de una venta que tiene un plan de pagos vigente: el plan se armó sobre ese monto.';
const cancelar = (ventaId: number) =>
    updateVenta(ventaId, { estado: 'CANCELADA', fechaCancelacion: new Date().toISOString(), motivoCancelacion: 'Desistió' } as any);
const MENSAJE_SALDO_CAMBIO = 'El saldo pendiente del plan cambió mientras se preparaba el reemplazo (se registró un pago o un recargo). Actualizá la página y revisá el saldo antes de volver a intentarlo.';

beforeEach(async () => {
    await resetDb();
});

afterAll(async () => {
    await prisma.$disconnect();
});

describe('#399 — pago y reemplazo de plan concurrentes', () => {
    // Escenario B: el pago se validó contra el plan v1; mientras espera, el reemplazo confirma v2.
    test('reemplazo primero y pago después: el pago no se imputa al plan reemplazado (409, sin escrituras)', async () => {
        const { ventaId, planId, cuota1Id } = await ventaConPagoInicial();
        const cuotaAntes = await prisma.cuotaPlanPago.findUniqueOrThrow({ where: { id: cuota1Id } });

        const lock = retenerLock(bloquearVenta(ventaId));
        await lock.tomado;
        const reemplazo = resultado(reemplazarPlanPagoVigente(ventaId, payloadReemplazo(planId, ['4000.00', '4000.00'])));
        await esperarBloqueados(1);
        const pago = resultado(pagar(ventaId, cuota1Id, 500));
        await esperarQueSeBloqueeOTermine(pago, 2);
        lock.liberar();
        await lock.terminado;

        const r = await reemplazo;
        const p = await pago;
        expect(r.ok).toBe(true);
        expect(p).toMatchObject({ ok: false, error: { statusCode: 409, message: MENSAJE_PLAN_REEMPLAZADO } });

        const f = await verificarConservacion(ventaId);
        expect(f.pagos.map((x) => x.monto.toFixed(2))).toEqual(['1000.00']);
        expect(f.vigente.version).toBe(2);
        expect(D(f.vigente.montoTotalPlanificado).toFixed(2)).toBe('8000.00');
        // La cuota del plan anterior quedó como estaba.
        const cuotaDespues = await prisma.cuotaPlanPago.findUniqueOrThrow({ where: { id: cuota1Id } });
        expect(cuotaDespues).toEqual(cuotaAntes);
    });

    // Escenario A: el reemplazo se preparó sobre el saldo 8000; antes de que confirme se registra un pago.
    test('pago primero y reemplazo después: el saldo refinanciado no omite el pago (409, el plan no cambia)', async () => {
        const { ventaId, planId, cuota1Id } = await ventaConPagoInicial();

        const lock = retenerLock(bloquearVenta(ventaId));
        await lock.tomado;
        const pago = resultado(pagar(ventaId, cuota1Id, 500));
        await esperarBloqueados(1);
        const reemplazo = resultado(reemplazarPlanPagoVigente(ventaId, payloadReemplazo(planId, ['4000.00', '4000.00'])));
        await esperarQueSeBloqueeOTermine(reemplazo, 2);
        lock.liberar();
        await lock.terminado;

        const p = await pago;
        const r = await reemplazo;
        expect(p.ok).toBe(true);
        expect(r).toMatchObject({ ok: false, error: { statusCode: 409, message: MENSAJE_SALDO_CAMBIO } });

        const f = await verificarConservacion(ventaId);
        expect(f.planes).toHaveLength(1);
        expect(f.vigente.id).toBe(planId);
        expect(f.pagos.map((x) => x.monto.toFixed(2))).toEqual(['1000.00', '500.00']);
        expect(f.saldoVigente.toFixed(2)).toBe('7500.00');
        expect(f.venta.estadoCobro).toBe('EN_CURSO');
    });

    test('con el saldo ya actualizado, un reemplazo por el saldo correcto confirma y conserva el historial', async () => {
        const { ventaId, planId, cuota1Id } = await ventaConPagoInicial();
        await pagar(ventaId, cuota1Id, 500);

        const r = await reemplazarPlanPagoVigente(ventaId, payloadReemplazo(planId, ['3750.00', '3750.00']));

        expect(r.saldoPendienteRealUsado).toBe(7500);
        const f = await verificarConservacion(ventaId);
        expect(f.planes.map((p) => [p.version, p.estadoPlan, p.esVigente])).toEqual([
            [1, 'REEMPLAZADO', false],
            [2, 'VIGENTE', true],
        ]);
        // Plan v1 y sus cuotas quedan como historial, con sus pagos.
        expect(f.planes[0].cuotas.map((c) => [c.montoPagado.toFixed(2), c.saldoPendiente.toFixed(2), c.estadoCuota])).toEqual([
            ['1500.00', '1500.00', 'PAGO_PARCIAL'],
            ['0.00', '3000.00', 'PENDIENTE'],
            ['0.00', '3000.00', 'PENDIENTE'],
        ]);
        expect(f.pagos.every((p) => p.planPagoId === planId)).toBe(true);
        expect(f.venta.estadoCobro).toBe('EN_CURSO');
    });

    // Escenario C: dos operadores reemplazan el mismo plan a la vez.
    test('dos reemplazos simultáneos del mismo plan: uno confirma v2 y el otro recibe 409 claro, sin escrituras parciales', async () => {
        const { ventaId, planId } = await ventaConPagoInicial();

        const lock = retenerLock(bloquearVenta(ventaId));
        await lock.tomado;
        const r1 = resultado(reemplazarPlanPagoVigente(ventaId, payloadReemplazo(planId, ['4000.00', '4000.00'])));
        await esperarBloqueados(1);
        const r2 = resultado(reemplazarPlanPagoVigente(ventaId, payloadReemplazo(planId, ['2000.00', '2000.00', '2000.00', '2000.00'])));
        await esperarQueSeBloqueeOTermine(r2, 2);
        lock.liberar();
        await lock.terminado;

        expect((await r1).ok).toBe(true);
        expect(await r2).toMatchObject({ ok: false, error: { statusCode: 409, message: MENSAJE_PLAN_CAMBIO } });

        const f = await verificarConservacion(ventaId);
        expect(f.planes.map((p) => p.version)).toEqual([1, 2]);
        expect(f.vigente.cuotas.map((c) => c.montoOriginal.toFixed(2))).toEqual(['4000.00', '4000.00']);
        expect(await prisma.cuotaPlanPago.count({ where: { planPago: { ventaId } } })).toBe(3 + 2);
    });

    // Solicitud desactualizada: el formulario se abrió sobre v1, pero v1 ya fue reemplazado por v2 y
    // v2 recibió pagos. Aunque la suma coincida con el saldo de v2, no reemplaza un plan distinto.
    test('un reemplazo preparado sobre un plan que ya no es el vigente → 409, no reemplaza silenciosamente al nuevo', async () => {
        const { ventaId, planId: v1 } = await ventaConPagoInicial();
        const r = await reemplazarPlanPagoVigente(ventaId, payloadReemplazo(v1, ['4000.00', '4000.00']));
        await pagar(ventaId, r.cuotas[0].id, 1000);
        const antes = await estadoFinanciero(ventaId);

        const desactualizado = await resultado(
            reemplazarPlanPagoVigente(ventaId, payloadReemplazo(v1, ['3500.00', '3500.00'])),
        );

        expect(desactualizado).toMatchObject({ ok: false, error: { statusCode: 409, message: MENSAJE_PLAN_CAMBIO } });
        const despues = await verificarConservacion(ventaId);
        expect(despues.planes).toEqual(antes.planes);
        expect(despues.pagos).toEqual(antes.pagos);
    });
});

describe('#399 — formulario de reemplazo desactualizado', () => {
    // El formulario se abrió con saldo 8000; antes de enviarlo otro operador registró 500. El plan
    // vigente es el mismo (planVigenteEsperadoId coincide), pero el cronograma suma el saldo viejo.
    test('mismo plan vigente y saldo ya cambiado antes de enviar: 409 sin crear un plan incorrecto', async () => {
        const { ventaId, planId, cuota1Id } = await ventaConPagoInicial();
        await pagar(ventaId, cuota1Id, 500);
        const antes = await estadoFinanciero(ventaId);

        const desactualizado = await resultado(reemplazarPlanPagoVigente(ventaId, payloadReemplazo(planId, ['4000.00', '4000.00'])));

        expect(desactualizado).toMatchObject({
            ok: false,
            error: { statusCode: 409, message: 'La suma de las cuotas (8000.00) no coincide con el monto esperado (7500.00): sobran 500.00' },
        });
        const despues = await verificarConservacion(ventaId);
        expect(despues.planes).toEqual(antes.planes);
        expect(despues.pagos.map((x) => x.monto.toFixed(2))).toEqual(['1000.00', '500.00']);

        // Con el saldo actualizado (7500) el operador decide de nuevo las condiciones y confirma.
        const correcto = await reemplazarPlanPagoVigente(ventaId, payloadReemplazo(planId, ['2500.00', '2500.00', '2500.00']));
        expect(correcto.saldoPendienteRealUsado).toBe(7500);
        await verificarConservacion(ventaId);
    });
});

describe('#399 — ventas canceladas: sin alta ni reemplazo de planes', () => {
    test('crear el plan de una venta cancelada → 409 sin crear nada', async () => {
        const ventaId = await ventaSinPlan();
        await cancelar(ventaId);

        const r = await resultado(createPlanPagoInicial(ventaId, payloadPlanInicial(MONTO_VENTA, ['9000.00']) as any));

        expect(r).toMatchObject({ ok: false, error: { statusCode: 409, message: MENSAJE_CANCELADA_SIN_PLANES } });
        expect(await prisma.planPago.count({ where: { ventaId } })).toBe(0);
    });

    test('reemplazar el plan de una venta cancelada → 409; planes, cuotas y pagos se conservan', async () => {
        const { ventaId, planId } = await ventaConPagoInicial();
        await cancelar(ventaId);
        const antes = await estadoFinanciero(ventaId);

        const r = await resultado(reemplazarPlanPagoVigente(ventaId, payloadReemplazo(planId, ['8000.00'])));

        expect(r).toMatchObject({ ok: false, error: { statusCode: 409, message: MENSAJE_CANCELADA_SIN_PLANES } });
        const despues = await estadoFinanciero(ventaId);
        expect(despues.planes).toEqual(antes.planes);
        expect(despues.pagos).toEqual(antes.pagos);
        // El plan no se cierra por la cancelación: queda vigente como historial.
        expect(despues.vigente.id).toBe(planId);
    });

    test.each([
        ['la cancelación confirma antes', 'cancelacion'],
        ['el alta confirma antes', 'alta'],
    ])('cancelación y alta de plan concurrentes: %s', async (_caso, primero) => {
        const ventaId = await ventaSinPlan();
        const lock = retenerLock(bloquearVenta(ventaId));
        await lock.tomado;
        const lanzarCancelacion = () => resultado(cancelar(ventaId));
        const lanzarAlta = () => resultado(createPlanPagoInicial(ventaId, payloadPlanInicial(MONTO_VENTA, ['9000.00']) as any));
        const p1 = primero === 'cancelacion' ? lanzarCancelacion() : lanzarAlta();
        await esperarBloqueados(1);
        const p2 = primero === 'cancelacion' ? lanzarAlta() : lanzarCancelacion();
        await esperarBloqueados(2);
        lock.liberar();
        await lock.terminado;
        const [r1, r2] = [await p1, await p2];
        const [cancelacion, alta] = primero === 'cancelacion' ? [r1, r2] : [r2, r1];

        expect(cancelacion.ok).toBe(true);
        const f = await estadoFinanciero(ventaId);
        expect(f.venta.estado).toBe('CANCELADA');
        if (primero === 'cancelacion') {
            expect(alta).toMatchObject({ ok: false, error: { statusCode: 409, message: MENSAJE_CANCELADA_SIN_PLANES } });
            expect(f.planes).toHaveLength(0);
        } else {
            // Confirmó legítimamente antes de la cancelación: se conserva, no se deshace.
            expect(alta.ok).toBe(true);
            expect(f.planes).toHaveLength(1);
            expect(f.vigente.cuotas).toHaveLength(1);
        }
    });

    test.each([
        ['la cancelación confirma antes', 'cancelacion'],
        ['el reemplazo confirma antes', 'reemplazo'],
    ])('cancelación y reemplazo de plan concurrentes: %s', async (_caso, primero) => {
        const { ventaId, planId } = await ventaConPagoInicial();
        const lock = retenerLock(bloquearVenta(ventaId));
        await lock.tomado;
        const lanzarCancelacion = () => resultado(cancelar(ventaId));
        const lanzarReemplazo = () => resultado(reemplazarPlanPagoVigente(ventaId, payloadReemplazo(planId, ['4000.00', '4000.00'])));
        const p1 = primero === 'cancelacion' ? lanzarCancelacion() : lanzarReemplazo();
        await esperarBloqueados(1);
        const p2 = primero === 'cancelacion' ? lanzarReemplazo() : lanzarCancelacion();
        await esperarBloqueados(2);
        lock.liberar();
        await lock.terminado;
        const [r1, r2] = [await p1, await p2];
        const [cancelacion, reemplazo] = primero === 'cancelacion' ? [r1, r2] : [r2, r1];

        expect(cancelacion.ok).toBe(true);
        const f = await verificarConservacion(ventaId);
        expect(f.venta.estado).toBe('CANCELADA');
        expect(f.pagos.map((x) => x.monto.toFixed(2))).toEqual(['1000.00']);
        if (primero === 'cancelacion') {
            expect(reemplazo).toMatchObject({ ok: false, error: { statusCode: 409, message: MENSAJE_CANCELADA_SIN_PLANES } });
            expect(f.planes.map((p) => p.version)).toEqual([1]);
        } else {
            expect(reemplazo.ok).toBe(true);
            expect(f.planes.map((p) => [p.version, p.esVigente])).toEqual([[1, false], [2, true]]);
        }
    });
});

describe('#399 — monto de la venta con plan vigente', () => {
    async function ventaPagadaCompleta() {
        const ventaId = await ventaSinPlan('1000.00');
        const plan = await createPlanPagoInicial(ventaId, payloadPlanInicial('1000.00', ['1000.00']) as any);
        await pagar(ventaId, plan!.cuotas[0].id, 1000);
        return ventaId;
    }

    test('sin plan, el monto se modifica', async () => {
        const ventaId = await ventaSinPlan();

        await updateVenta(ventaId, { monto: 9500 } as any);

        expect(D((await prisma.venta.findUniqueOrThrow({ where: { id: ventaId } })).monto).toFixed(2)).toBe('9500.00');
    });

    test.each([
        ['plan vigente sin pagos', async () => {
            const ventaId = await ventaSinPlan();
            await createPlanPagoInicial(ventaId, payloadPlanInicial(MONTO_VENTA, ['9000.00']) as any);
            return ventaId;
        }],
        ['plan vigente con pagos parciales', async () => (await ventaConPagoInicial()).ventaId],
        ['plan vigente totalmente pagado', ventaPagadaCompleta],
    ])('%s: cambiar el monto → 409 sin modificar importes, cuotas ni pagos', async (_caso, preparar) => {
        const ventaId = await preparar();
        const antes = await estadoFinanciero(ventaId);

        const r = await resultado(updateVenta(ventaId, { monto: 12345.67 } as any));

        expect(r).toMatchObject({ ok: false, error: { statusCode: 409, message: MENSAJE_MONTO_CON_PLAN } });
        const despues = await estadoFinanciero(ventaId);
        expect(despues.venta).toEqual(antes.venta);
        expect(despues.planes).toEqual(antes.planes);
        expect(despues.pagos).toEqual(antes.pagos);
    });

    test('con plan vigente, el mismo monto y otros campos (incluido el estado de cobro manual) se editan', async () => {
        const { ventaId } = await ventaConPagoInicial();

        await updateVenta(ventaId, { monto: 9000, tipoPago: 'TRANSFERENCIA', estadoCobro: 'PAGO_COMPLETO' } as any);

        const venta = await prisma.venta.findUniqueOrThrow({ where: { id: ventaId } });
        expect([D(venta.monto).toFixed(2), venta.tipoPago, venta.estadoCobro]).toEqual(['9000.00', 'TRANSFERENCIA', 'PAGO_COMPLETO']);
    });

    test('alta de plan y cambio de monto concurrentes: si el alta confirma antes, el cambio de monto → 409', async () => {
        const ventaId = await ventaSinPlan();
        const lock = retenerLock(bloquearVenta(ventaId));
        await lock.tomado;
        const alta = resultado(createPlanPagoInicial(ventaId, payloadPlanInicial(MONTO_VENTA, ['9000.00']) as any));
        await esperarBloqueados(1);
        const edicion = resultado(updateVenta(ventaId, { monto: 9500 } as any));
        await esperarBloqueados(2);
        lock.liberar();
        await lock.terminado;

        expect((await alta).ok).toBe(true);
        expect(await edicion).toMatchObject({ ok: false, error: { statusCode: 409, message: MENSAJE_MONTO_CON_PLAN } });
        const f = await estadoFinanciero(ventaId);
        expect(D(f.venta.monto).toFixed(2)).toBe('9000.00');
        expect(D(f.vigente.montoTotalPlanificado).toFixed(2)).toBe('9000.00');
    });

    test.each([
        ['el reemplazo llega antes', 'reemplazo'],
        ['el cambio de monto llega antes', 'monto'],
    ])('reemplazo y cambio de monto concurrentes (%s): el monto no cambia y el reemplazo confirma', async (_caso, primero) => {
        const { ventaId, planId } = await ventaConPagoInicial();
        const lock = retenerLock(bloquearVenta(ventaId));
        await lock.tomado;
        const lanzarReemplazo = () => resultado(reemplazarPlanPagoVigente(ventaId, payloadReemplazo(planId, ['8000.00'])));
        const lanzarEdicion = () => resultado(updateVenta(ventaId, { monto: 9500 } as any));
        const p1 = primero === 'reemplazo' ? lanzarReemplazo() : lanzarEdicion();
        await esperarBloqueados(1);
        const p2 = primero === 'reemplazo' ? lanzarEdicion() : lanzarReemplazo();
        await esperarBloqueados(2);
        lock.liberar();
        await lock.terminado;
        const [r1, r2] = [await p1, await p2];
        const [reemplazo, edicion] = primero === 'reemplazo' ? [r1, r2] : [r2, r1];

        expect(reemplazo.ok).toBe(true);
        expect(edicion).toMatchObject({ ok: false, error: { statusCode: 409, message: MENSAJE_MONTO_CON_PLAN } });
        const f = await verificarConservacion(ventaId);
        expect(D(f.venta.monto).toFixed(2)).toBe('9000.00');
        expect(f.vigente.version).toBe(2);
    });
});

describe('#399 — estado de cobro manual (capacidad pedida por el cliente)', () => {
    test('la edición manual no toca saldos ni pagos y el próximo pago lo recalcula', async () => {
        const { ventaId, cuota1Id } = await ventaConPagoInicial();
        const antes = await estadoFinanciero(ventaId);

        await updateVenta(ventaId, { estadoCobro: 'PAGO_COMPLETO' } as any);

        const manual = await estadoFinanciero(ventaId);
        expect(manual.venta.estadoCobro).toBe('PAGO_COMPLETO');
        expect(manual.planes).toEqual(antes.planes);
        expect(manual.pagos).toEqual(antes.pagos);
        expect(manual.saldoVigente.toFixed(2)).toBe('8000.00');

        await pagar(ventaId, cuota1Id, 500);

        expect((await prisma.venta.findUniqueOrThrow({ where: { id: ventaId } })).estadoCobro).toBe('EN_CURSO');
    });
});

describe('#399 — alta del plan inicial', () => {
    // Escenario D.
    test('dos altas simultáneas del plan inicial: una crea v1 y la otra recibe 409 claro', async () => {
        const ventaId = await ventaSinPlan();

        const lock = retenerLock(bloquearVenta(ventaId));
        await lock.tomado;
        const c1 = resultado(createPlanPagoInicial(ventaId, payloadPlanInicial(MONTO_VENTA, ['4500.00', '4500.00']) as any));
        await esperarBloqueados(1);
        const c2 = resultado(createPlanPagoInicial(ventaId, payloadPlanInicial(MONTO_VENTA, ['9000.00']) as any));
        await esperarQueSeBloqueeOTermine(c2, 2);
        lock.liberar();
        await lock.terminado;

        expect((await c1).ok).toBe(true);
        expect(await c2).toMatchObject({ ok: false, error: { statusCode: 409, message: 'La venta ya tiene un plan de pago vigente' } });
        const f = await estadoFinanciero(ventaId);
        expect(f.planes).toHaveLength(1);
        expect(f.vigente.cuotas.map((c) => c.montoOriginal.toFixed(2))).toEqual(['4500.00', '4500.00']);
    });

    test('el plan inicial se valida contra el monto vigente de la venta, no contra una lectura previa', async () => {
        const ventaId = await ventaSinPlan();

        const lock = retenerLock(bloquearVenta(ventaId));
        await lock.tomado;
        const edicion = resultado(updateVenta(ventaId, { monto: 9500 } as any));
        await esperarBloqueados(1);
        const alta = resultado(createPlanPagoInicial(ventaId, payloadPlanInicial(MONTO_VENTA, ['9000.00']) as any));
        await esperarQueSeBloqueeOTermine(alta, 2);
        lock.liberar();
        await lock.terminado;

        expect((await edicion).ok).toBe(true);
        expect(await alta).toMatchObject({
            ok: false,
            error: { statusCode: 409, message: MENSAJE_MONTO_VENTA_CAMBIO },
        });
        expect(await prisma.planPago.count({ where: { ventaId } })).toBe(0);
    });
});

describe('#399 — garantías existentes de pagos (regresión)', () => {
    test('dos pagos simultáneos sobre la misma cuota: ambos se aplican sin lost update', async () => {
        const { ventaId, cuota1Id } = await ventaConPagoInicial();

        const lock = retenerLock(bloquearVenta(ventaId));
        await lock.tomado;
        const p1 = resultado(pagar(ventaId, cuota1Id, 1200.5));
        await esperarBloqueados(1);
        const p2 = resultado(pagar(ventaId, cuota1Id, 799.5));
        await esperarBloqueados(2);
        lock.liberar();
        await lock.terminado;

        expect((await p1).ok).toBe(true);
        expect((await p2).ok).toBe(true);
        const f = await verificarConservacion(ventaId);
        const cuota1 = f.vigente.cuotas[0];
        expect([cuota1.montoPagado.toFixed(2), cuota1.saldoPendiente.toFixed(2), cuota1.estadoCuota]).toEqual(['3000.00', '0.00', 'PAGA']);
    });

    test('dos pagos simultáneos que juntos superan el saldo de la cuota: uno confirma y el otro 409', async () => {
        const { ventaId, cuota1Id } = await ventaConPagoInicial();

        const lock = retenerLock(bloquearVenta(ventaId));
        await lock.tomado;
        const p1 = resultado(pagar(ventaId, cuota1Id, 1500));
        await esperarBloqueados(1);
        const p2 = resultado(pagar(ventaId, cuota1Id, 1500));
        await esperarBloqueados(2);
        lock.liberar();
        await lock.terminado;

        expect((await p1).ok).toBe(true);
        expect(await p2).toMatchObject({ ok: false, error: { statusCode: 409, message: 'El monto del pago supera el saldo pendiente de la cuota' } });
        const f = await verificarConservacion(ventaId);
        expect(f.pagos.map((x) => x.monto.toFixed(2))).toEqual(['1000.00', '1500.00']);
    });

    test('el pago que completa el saldo deja la venta en PAGO_COMPLETO', async () => {
        const ventaId = await ventaSinPlan('1000.00');
        const plan = await createPlanPagoInicial(ventaId, payloadPlanInicial('1000.00', ['400.10', '599.90']) as any);
        await pagar(ventaId, plan!.cuotas[0].id, 400.1);
        expect((await prisma.venta.findUniqueOrThrow({ where: { id: ventaId } })).estadoCobro).toBe('EN_CURSO');

        const r = await pagar(ventaId, plan!.cuotas[1].id, 599.9);

        expect(r.resumen).toMatchObject({ saldoPendienteTotal: 0, estadoCobro: 'PAGO_COMPLETO' });
        const f = await verificarConservacion(ventaId);
        expect(f.venta.estadoCobro).toBe('PAGO_COMPLETO');
        expect(f.vigente.cuotas.map((c) => c.estadoCuota)).toEqual(['PAGA', 'PAGA']);
    });

    test('pago y cancelación de la venta: si la cancelación confirma antes, el pago responde 409', async () => {
        const { ventaId, cuota1Id } = await ventaConPagoInicial();

        const lock = retenerLock(bloquearVenta(ventaId));
        await lock.tomado;
        const cancelacion = resultado(updateVenta(ventaId, { estado: 'CANCELADA', fechaCancelacion: new Date().toISOString(), motivoCancelacion: 'Desistió' } as any));
        await esperarBloqueados(1);
        const pago = resultado(pagar(ventaId, cuota1Id, 500));
        await esperarBloqueados(2);
        lock.liberar();
        await lock.terminado;

        expect((await cancelacion).ok).toBe(true);
        expect(await pago).toMatchObject({ ok: false, error: { statusCode: 409, message: 'No se pueden registrar pagos ni recargos sobre una venta cancelada' } });
        const f = await estadoFinanciero(ventaId);
        expect(f.venta.estado).toBe('CANCELADA');
        expect(f.pagos.map((x) => x.monto.toFixed(2))).toEqual(['1000.00']);
    });

    test('pago y cancelación de la venta: si el pago confirma antes, se conserva al cancelar', async () => {
        const { ventaId, cuota1Id } = await ventaConPagoInicial();

        const lock = retenerLock(bloquearVenta(ventaId));
        await lock.tomado;
        const pago = resultado(pagar(ventaId, cuota1Id, 500));
        await esperarBloqueados(1);
        const cancelacion = resultado(updateVenta(ventaId, { estado: 'CANCELADA', fechaCancelacion: new Date().toISOString(), motivoCancelacion: 'Desistió' } as any));
        await esperarBloqueados(2);
        lock.liberar();
        await lock.terminado;

        expect((await pago).ok).toBe(true);
        expect((await cancelacion).ok).toBe(true);
        const f = await verificarConservacion(ventaId);
        expect(f.venta.estado).toBe('CANCELADA');
        expect(f.pagos.map((x) => x.monto.toFixed(2))).toEqual(['1000.00', '500.00']);
    });

    test('operaciones financieras sobre ventas diferentes no se esperan entre sí', async () => {
        const a = await ventaConPagoInicial();
        const b = await ventaConPagoInicial();

        const lock = retenerLock(bloquearVenta(a.ventaId));
        await lock.tomado;
        try {
            await pagar(b.ventaId, b.cuota1Id, 250);
            await reemplazarPlanPagoVigente(b.ventaId, payloadReemplazo(b.planId, ['7750.00']));
        } finally {
            lock.liberar();
            await lock.terminado;
        }
        await verificarConservacion(a.ventaId);
        const f = await verificarConservacion(b.ventaId);
        expect(f.vigente.version).toBe(2);
    });

    test('recargo sobre una cuota cuyo plan fue reemplazado → 409 sin modificar la cuota', async () => {
        const ventaId = await ventaSinPlan();
        const pasado = Date.now() - 3 * MES;
        const plan = await createPlanPagoInicial(ventaId, {
            ...payloadPlanInicial(MONTO_VENTA, ['3000.00', '3000.00', '3000.00']),
            fechaInicio: new Date(pasado).toISOString(), cuotas: cronograma(['3000.00', '3000.00', '3000.00'], pasado),
        } as any);
        const cuota1 = plan!.cuotas[0];
        await pagar(ventaId, cuota1.id, 1000);
        const cuotaAntes = await prisma.cuotaPlanPago.findUniqueOrThrow({ where: { id: cuota1.id } });

        const lock = retenerLock(bloquearVenta(ventaId));
        await lock.tomado;
        const reemplazo = resultado(reemplazarPlanPagoVigente(ventaId, payloadReemplazo(plan!.id, ['8000.00'])));
        await esperarBloqueados(1);
        const recargo = resultado(aplicarRecargoManualEnVenta(ventaId, { cuotaId: cuota1.id, montoRecargo: 100 }));
        await esperarQueSeBloqueeOTermine(recargo, 2);
        lock.liberar();
        await lock.terminado;

        expect((await reemplazo).ok).toBe(true);
        expect(await recargo).toMatchObject({ ok: false, error: { statusCode: 409 } });
        expect(await prisma.cuotaPlanPago.findUniqueOrThrow({ where: { id: cuota1.id } })).toEqual(cuotaAntes);
        await verificarConservacion(ventaId);
    });
});

describe('#399 — atomicidad', () => {
    // Un trigger de la base descartable hace fallar una escritura posterior a la creación del pago o
    // del plan nuevo. Se elimina al terminar cada test.
    afterEach(async () => {
        await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS "test_falla_399" ON "CuotaPlanPago"');
        await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS "test_falla_399"()');
    });

    async function fallarEscrituraDeCuotas(operacion: 'INSERT' | 'UPDATE') {
        await prisma.$executeRawUnsafe(`CREATE FUNCTION "test_falla_399"() RETURNS trigger LANGUAGE plpgsql AS $$
            BEGIN RAISE EXCEPTION 'falla forzada (#399)'; END $$`);
        await prisma.$executeRawUnsafe(`CREATE TRIGGER "test_falla_399" BEFORE ${operacion} ON "CuotaPlanPago"
            FOR EACH ROW EXECUTE FUNCTION "test_falla_399"()`);
    }

    test('si falla la actualización de la cuota, el pago no queda registrado', async () => {
        const { ventaId, cuota1Id } = await ventaConPagoInicial();
        const antes = await estadoFinanciero(ventaId);
        await fallarEscrituraDeCuotas('UPDATE');

        expect((await resultado(pagar(ventaId, cuota1Id, 500))).ok).toBe(false);

        const despues = await estadoFinanciero(ventaId);
        expect(despues.pagos).toEqual(antes.pagos);
        expect(despues.planes).toEqual(antes.planes);
        expect(despues.venta.estadoCobro).toBe(antes.venta.estadoCobro);
    });

    test('si falla la creación de las cuotas nuevas, el reemplazo no deja escrituras parciales', async () => {
        const { ventaId, planId } = await ventaConPagoInicial();
        const antes = await estadoFinanciero(ventaId);
        await fallarEscrituraDeCuotas('INSERT');

        expect((await resultado(reemplazarPlanPagoVigente(ventaId, payloadReemplazo(planId, ['8000.00'])))).ok).toBe(false);

        const despues = await estadoFinanciero(ventaId);
        expect(despues.planes).toEqual(antes.planes);
        expect(despues.vigente.id).toBe(planId);
        expect(despues.pagos).toEqual(antes.pagos);
    });
});
