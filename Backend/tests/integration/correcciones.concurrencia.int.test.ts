// Concurrencia de las correcciones de D3.2A (AI-063). PostgreSQL real y services reales, sin sleeps:
// una transacción retiene el lock de la venta o del lote, las operaciones quedan esperando
// (esperarBloqueados) y al liberarlo continúan en orden de llegada.
//
// - Corrección de plan: es el reemplazo de un plan vigente sin pagos (mismo service, mismo lock de la
//   venta). Los escenarios con pagos ya están en pagos.concurrencia.int.test.ts.
// - Reserva consumida: la edición y la venta toman primero el lock del lote (loteLock.ts).
import { Prisma } from '../../src/generated/prisma';
import { createVenta, updateVenta } from '../../src/services/venta.service';
import { createReserva, MENSAJE_RESERVA_CONSUMIDA_PROTEGIDA, updateReserva } from '../../src/services/reserva.service';
import {
    aplicarRecargoManualEnVenta, createPlanPagoInicial, reemplazarPlanPagoVigente, registrarPagoEnVenta,
} from '../../src/services/pago.service';
import {
    bloquearLote, crearLote, crearPersona, esperarBloqueados, prisma, resetDb, resultado, retenerLock,
} from './support/db';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const DIA = 24 * 60 * 60 * 1000;
const MES = 30 * DIA;
const ADMIN = { role: 'ADMINISTRADOR' };

const MENSAJE_PLAN_CAMBIO = 'El plan de pagos ya no es el que se estaba reemplazando: otra operación lo modificó. Actualizá la página y revisá el plan vigente antes de volver a intentarlo.';
const MENSAJE_SALDO_CAMBIO = 'El saldo pendiente del plan cambió mientras se preparaba el reemplazo (se registró un pago o un recargo). Actualizá la página y revisá el saldo antes de volver a intentarlo.';
const MENSAJE_PLAN_REEMPLAZADO = 'El plan de pagos fue reemplazado mientras se registraba el pago. El pago no se registró: actualizá la página y revisá el plan vigente.';
const MENSAJE_CORRECCION_CON_PAGOS = 'La venta tiene pagos registrados: la nueva versión del plan es una refinanciación del saldo, no una corrección. Elegí "Refinanciación" e indicá el motivo. No se hicieron cambios.';
const MENSAJE_CANCELADA_SIN_PLANES = 'No se pueden crear ni reemplazar planes de pago sobre una venta cancelada';
const MENSAJE_RESERVA_CAMBIO_VENTA = 'La reserva del lote cambió mientras se registraba la venta. Revisá la reserva y volvé a intentarlo.';

let secuencia = 0;
const siguiente = () => ++secuencia;

const cronograma = (montos: string[], desde: number) => montos.map((monto, i) => ({
    numeroCuota: i + 1, tipoCuota: 'CUOTA', fechaVencimiento: new Date(desde + (i + 1) * MES).toISOString(),
    montoOriginal: Number(monto),
}));

const correccion = (planVigenteEsperadoId: number, montos: string[]) => ({
    nombre: 'Plan corregido', tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: montos.length,
    fechaInicio: new Date().toISOString(), cuotas: cronograma(montos, Date.now()), planVigenteEsperadoId,
    origen: 'CORRECCION', motivo: 'Cuotas mal cargadas',
} as any);

/** Venta de 9.000 con plan v1 de 3 × 3.000 ya vencidas (admiten recargo) y sin pagos. */
async function ventaConPlanSinPagos() {
    const lote = await crearLote();
    const comprador = await crearPersona();
    const venta = await createVenta({ moneda: 'ARS',
        loteId: lote.id, compradorId: comprador.id, numero: `VC-${siguiente()}`, fechaVenta: new Date().toISOString(),
        monto: 9000, tipoPago: 'CUOTAS',
    } as any);
    const desde = Date.now() - 4 * MES;
    const plan = await createPlanPagoInicial(venta.id, {
        nombre: 'Plan inicial', tipoFinanciacion: 'CUOTAS_FIJAS', moneda: 'ARS', cantidadCuotas: 3, montoTotalPlanificado: 9000,
        fechaInicio: new Date(desde).toISOString(), cuotas: cronograma(['3000.00', '3000.00', '3000.00'], desde),
    } as any);
    return { ventaId: venta.id, planId: plan!.id, cuota1Id: plan!.cuotas[0].id };
}

const bloquearVenta = (ventaId: number) => (tx: typeof prisma) =>
    tx.$queryRaw`SELECT "id" FROM "Venta" WHERE "id" = ${ventaId} FOR UPDATE`;

const pagar = (ventaId: number, cuotaId: number, monto: number) =>
    registrarPagoEnVenta(ventaId, { cuotaId, fechaPago: new Date().toISOString(), monto, medioPago: 'EFECTIVO' });

const cancelar = (ventaId: number) =>
    updateVenta(ventaId, { estado: 'CANCELADA', fechaCancelacion: new Date().toISOString(), motivoCancelacion: 'Desistió' } as any);

/**
 * Lanza `primera`, espera a que quede bloqueada detrás del lock retenido, lanza `segunda`, espera a
 * que también quede bloqueada (o termine, si no toma ese lock) y libera: confirman en ese orden.
 */
async function enOrden<A, B>(tomarLock: (tx: typeof prisma) => Promise<unknown>, primera: () => Promise<A>, segunda: () => Promise<B>) {
    const lock = retenerLock(tomarLock);
    await lock.tomado;
    const p1 = resultado(primera());
    await esperarBloqueados(1);
    const p2 = resultado(segunda());
    await esperarBloqueados(2);
    lock.liberar();
    await lock.terminado;
    return [await p1, await p2] as const;
}

async function planes(ventaId: number) {
    return prisma.planPago.findMany({ where: { ventaId }, orderBy: { version: 'asc' }, include: { cuotas: { orderBy: { numeroCuota: 'asc' } } } });
}

beforeEach(async () => {
    await resetDb();
});

afterAll(async () => {
    await prisma.$disconnect();
});

describe('R-14 — corrección de un plan sin pagos, concurrente con otras operaciones financieras', () => {
    test('dos correcciones simultáneas del mismo plan: una crea v2 y la otra recibe 409, sin escrituras parciales', async () => {
        const { ventaId, planId } = await ventaConPlanSinPagos();

        const [a, b] = await enOrden(bloquearVenta(ventaId),
            () => reemplazarPlanPagoVigente(ventaId, correccion(planId, ['4500.00', '4500.00'])),
            () => reemplazarPlanPagoVigente(ventaId, correccion(planId, ['9000.00'])));

        expect(a.ok).toBe(true);
        expect(b).toMatchObject({ ok: false, error: { statusCode: 409, message: MENSAJE_PLAN_CAMBIO } });
        const p = await planes(ventaId);
        expect(p.map((x) => [x.version, x.estadoPlan, x.cuotas.length])).toEqual([[1, 'REEMPLAZADO', 3], [2, 'VIGENTE', 2]]);
    });

    test.each([
        ['la corrección confirma antes: el pago preparado sobre v1 no se traslada a v2', 'correccion'],
        ['el pago confirma antes: con un pago, la versión nueva ya no puede ser una corrección', 'pago'],
    ])('corrección y pago: %s', async (_caso, primero) => {
        const { ventaId, planId, cuota1Id } = await ventaConPlanSinPagos();
        const corregir = () => reemplazarPlanPagoVigente(ventaId, correccion(planId, ['9000.00']));
        const pagarV1 = () => pagar(ventaId, cuota1Id, 500);

        const [r1, r2] = primero === 'correccion'
            ? await enOrden(bloquearVenta(ventaId), corregir, pagarV1)
            : await enOrden(bloquearVenta(ventaId), pagarV1, corregir);

        const pagos = await prisma.pagoRegistrado.findMany({ where: { ventaId } });
        const p = await planes(ventaId);
        expect(r1.ok).toBe(true);
        if (primero === 'correccion') {
            expect(r2).toMatchObject({ ok: false, error: { statusCode: 409, message: MENSAJE_PLAN_REEMPLAZADO } });
            expect(pagos).toEqual([]);
            expect(p.map((x) => [x.version, x.esVigente])).toEqual([[1, false], [2, true]]);
            expect(p[0].cuotas.every((c) => c.montoPagado.isZero())).toBe(true);
        } else {
            // AI-063: la regla de origen se decide con el lock tomado, antes de comparar el saldo.
            expect(r2).toMatchObject({ ok: false, error: { statusCode: 409, message: MENSAJE_CORRECCION_CON_PAGOS } });
            expect(pagos.map((x) => [x.planPagoId, x.monto.toFixed(2)])).toEqual([[planId, '500.00']]);
            expect(p.map((x) => [x.version, x.esVigente])).toEqual([[1, true]]);
        }
    });

    test.each([
        ['la corrección confirma antes: el recargo sobre la cuota de v1 se rechaza', 'correccion'],
        ['el recargo confirma antes: la corrección por el capital sin recargo se rechaza', 'recargo'],
    ])('corrección y recargo: %s', async (_caso, primero) => {
        const { ventaId, planId, cuota1Id } = await ventaConPlanSinPagos();
        const cuotaAntes = await prisma.cuotaPlanPago.findUniqueOrThrow({ where: { id: cuota1Id } });
        const corregir = () => reemplazarPlanPagoVigente(ventaId, correccion(planId, ['9000.00']));
        const recargar = () => aplicarRecargoManualEnVenta(ventaId, { cuotaId: cuota1Id, montoRecargo: 300 });

        const [r1, r2] = primero === 'correccion'
            ? await enOrden(bloquearVenta(ventaId), corregir, recargar)
            : await enOrden(bloquearVenta(ventaId), recargar, corregir);

        expect(r1.ok).toBe(true);
        const cuota1 = await prisma.cuotaPlanPago.findUniqueOrThrow({ where: { id: cuota1Id } });
        const p = await planes(ventaId);
        if (primero === 'correccion') {
            expect(r2).toMatchObject({ ok: false, error: { statusCode: 409 } });
            expect(cuota1).toEqual(cuotaAntes);
            expect(p.map((x) => x.esVigente)).toEqual([false, true]);
        } else {
            expect(r2).toMatchObject({ ok: false, error: { statusCode: 409, message: MENSAJE_SALDO_CAMBIO } });
            // El recargo se conserva y una corrección posterior tendrá que refinanciar 9.300.
            expect(cuota1.montoRecargoManual.toFixed(2)).toBe('300.00');
            expect(p.map((x) => x.esVigente)).toEqual([true]);
            const ok = await reemplazarPlanPagoVigente(ventaId, correccion(planId, ['9300.00']));
            expect(ok.saldoPendienteRealUsado).toBe(9300);
        }
    });

    test.each([
        ['la cancelación confirma antes: la corrección se rechaza', 'cancelacion'],
        ['la corrección confirma antes: la cancelación conserva v1 y v2', 'correccion'],
    ])('corrección y cancelación: %s', async (_caso, primero) => {
        const { ventaId, planId } = await ventaConPlanSinPagos();
        const corregir = () => reemplazarPlanPagoVigente(ventaId, correccion(planId, ['9000.00']));
        const cancelarVenta = () => cancelar(ventaId);

        const [r1, r2] = primero === 'cancelacion'
            ? await enOrden(bloquearVenta(ventaId), cancelarVenta, corregir)
            : await enOrden(bloquearVenta(ventaId), corregir, cancelarVenta);

        expect(r1.ok).toBe(true);
        const venta = await prisma.venta.findUniqueOrThrow({ where: { id: ventaId } });
        const p = await planes(ventaId);
        expect(venta.estado).toBe('CANCELADA');
        if (primero === 'cancelacion') {
            expect(r2).toMatchObject({ ok: false, error: { statusCode: 409, message: MENSAJE_CANCELADA_SIN_PLANES } });
            expect(p.map((x) => [x.version, x.estadoPlan])).toEqual([[1, 'VIGENTE']]);
        } else {
            expect(r2.ok).toBe(true);
            expect(p.map((x) => [x.version, x.estadoPlan])).toEqual([[1, 'REEMPLAZADO'], [2, 'VIGENTE']]);
        }
    });

    test('un formulario preparado sobre v1 no reemplaza a v2 aunque la venta siga teniendo un plan vigente', async () => {
        const { ventaId, planId } = await ventaConPlanSinPagos();
        await reemplazarPlanPagoVigente(ventaId, correccion(planId, ['4500.00', '4500.00']));
        const antes = await planes(ventaId);

        const r = await resultado(reemplazarPlanPagoVigente(ventaId, correccion(planId, ['9000.00'])));

        expect(r).toMatchObject({ ok: false, error: { statusCode: 409, message: MENSAJE_PLAN_CAMBIO } });
        expect(await planes(ventaId)).toEqual(antes);
    });
});

describe('AI-063 — edición de una reserva concurrente con su consumo', () => {
    async function reservaActiva() {
        const lote = await crearLote();
        await prisma.lote.update({ where: { id: lote.id }, data: { precio: D('10000') } });
        const cliente = await crearPersona();
        const reserva = await createReserva({ moneda: 'ARS',
            fechaReserva: new Date().toISOString(), loteId: lote.id, clienteId: cliente.id, numero: `RC-${siguiente()}`,
            fechaFinReserva: new Date(Date.now() + 15 * DIA).toISOString(), ofertaInicial: 10000, sena: 1000,
        }, ADMIN);
        const vender = () => createVenta({ moneda: 'ARS',
            loteId: lote.id, compradorId: cliente.id, numero: `VC-${siguiente()}`, fechaVenta: new Date().toISOString(),
            monto: 10000, tipoPago: 'CUOTAS',
        } as any);
        return { loteId: lote.id, reservaId: reserva.id, clienteId: cliente.id, vender };
    }

    test('la edición del cliente confirma antes: la venta validada con el cliente anterior se revierte (409)', async () => {
        const { loteId, reservaId, vender } = await reservaActiva();
        const otro = await crearPersona();

        const [edicion, venta] = await enOrden(bloquearLote(loteId),
            () => updateReserva(reservaId, { clienteId: otro.id } as any, ADMIN),
            vender);

        expect(edicion.ok).toBe(true);
        expect(venta).toMatchObject({ ok: false, error: { statusCode: 409, message: MENSAJE_RESERVA_CAMBIO_VENTA } });
        expect(await prisma.venta.count({ where: { loteId } })).toBe(0);
        expect(await prisma.reserva.findUniqueOrThrow({ where: { id: reservaId } }))
            .toMatchObject({ clienteId: otro.id, ventaId: null, estado: 'ACTIVA' });
        expect((await prisma.lote.findUniqueOrThrow({ where: { id: loteId } })).estado).toBe('RESERVADO');
    });

    test('la edición legítima de la seña confirma antes: la venta consume la reserva con la seña nueva', async () => {
        const { loteId, reservaId, vender } = await reservaActiva();

        const [edicion, venta] = await enOrden(bloquearLote(loteId),
            () => updateReserva(reservaId, { sena: 1500 } as any, ADMIN),
            vender);

        expect(edicion.ok).toBe(true);
        expect(venta.ok).toBe(true);
        const reserva = await prisma.reserva.findUniqueOrThrow({ where: { id: reservaId } });
        expect(reserva.sena?.toFixed(2)).toBe('1500.00');
        expect(reserva.ventaId).toBe((venta as any).value.id);
    });

    test('el consumo confirma antes: la edición de la seña se rechaza (409) y no escribe nada', async () => {
        const { loteId, reservaId, vender } = await reservaActiva();
        const otro = await crearPersona();

        const [venta, edicion] = await enOrden(bloquearLote(loteId),
            vender,
            () => updateReserva(reservaId, { sena: 2500, clienteId: otro.id, numero: 'RC-EDITADA' } as any, ADMIN));

        expect(venta.ok).toBe(true);
        expect(edicion).toMatchObject({ ok: false, error: { status: 409, message: MENSAJE_RESERVA_CONSUMIDA_PROTEGIDA } });
        const reserva = await prisma.reserva.findUniqueOrThrow({ where: { id: reservaId } });
        expect(reserva.sena?.toFixed(2)).toBe('1000.00');
        expect(reserva.numero).not.toBe('RC-EDITADA');
        expect(reserva.ventaId).toBe((venta as any).value.id);
    });

    test('una edición de la seña durante el alta del plan se rechaza y el plan se crea sobre la seña consumida', async () => {
        const { reservaId, vender } = await reservaActiva();
        const venta = await vender();
        const lock = retenerLock(bloquearVenta(venta.id));
        await lock.tomado;
        const alta = resultado(createPlanPagoInicial(venta.id, {
            nombre: 'Plan', tipoFinanciacion: 'CUOTAS_FIJAS', moneda: 'ARS', cantidadCuotas: 1, montoTotalPlanificado: 9000,
            fechaInicio: new Date().toISOString(), cuotas: cronograma(['9000.00'], Date.now()),
        } as any));
        await esperarBloqueados(1);

        // La edición toma el lock del lote, no el de la venta: no espera al alta y se rechaza.
        const edicion = await resultado(updateReserva(reservaId, { sena: 2000 } as any, ADMIN));
        lock.liberar();
        await lock.terminado;

        expect(edicion).toMatchObject({ ok: false, error: { status: 409 } });
        expect(await alta).toMatchObject({ ok: true });
        const [plan] = await planes(venta.id);
        expect(plan.montoTotalPlanificado.toFixed(2)).toBe('9000.00');
        expect((await prisma.reserva.findUniqueOrThrow({ where: { id: reservaId } })).sena?.toFixed(2)).toBe('1000.00');
    });
});
