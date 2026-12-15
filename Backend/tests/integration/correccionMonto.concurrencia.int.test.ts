// Concurrencia de la corrección de monto (AI-063, M2). PostgreSQL real y services reales, sin sleeps:
// una transacción retiene el lock de la venta, las dos operaciones quedan esperando
// (esperarBloqueados) y al liberarlo confirman en orden de llegada. Cada escenario se prueba en los
// dos órdenes.
//
// Se ejecuta con la restricción candidata `PlanPago_ventaId_vigente_key` aplicada, solo sobre la base
// descartable (no forma parte de la cadena de Prisma; ver migraciones-pendientes/): la corrección cierra
// el plan anterior antes de crear el nuevo y no deja dos planes vigentes.
import { readFileSync } from 'fs';
import { join } from 'path';
import { Prisma } from '../../src/generated/prisma';
import { createVenta, MENSAJE_MONTO_CON_PLAN_VIGENTE, updateVenta } from '../../src/services/venta.service';
import { createReserva } from '../../src/services/reserva.service';
import {
    aplicarRecargoManualEnVenta, corregirMontoVenta, createPlanPagoInicial, reemplazarPlanPagoVigente, registrarPagoEnVenta,
} from '../../src/services/pago.service';
import {
    MENSAJE_CORRECCION_MONTO_CON_DOCUMENTO, MENSAJE_CORRECCION_MONTO_CON_PAGOS, MENSAJE_CORRECCION_MONTO_CON_RECARGOS,
    MENSAJE_CORRECCION_MONTO_DESACTUALIZADA, MENSAJE_CORRECCION_MONTO_ESTADO,
} from '../../src/services/pagoCorreccionMonto.service';
import { restoreFileById, saveFileMetadata } from '../../src/services/file.service';
import { MENSAJE_PLAN_REEMPLAZO_DESACTUALIZADO } from '../../src/services/pagoPlanReemplazo.service';
import { crearLote, crearPersona, esperarBloqueados, prisma, resetDb, resultado, retenerLock } from './support/db';

jest.mock('../../src/storage', () => ({
    getObjectStorage: () => ({ hasObject: async () => true }),
}));

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const DIA = 24 * 60 * 60 * 1000;
const MES = 30 * DIA;
const ADMIN = { role: 'ADMINISTRADOR' };
const INDICE = 'PlanPago_ventaId_vigente_key';
const SQL_INDICE = readFileSync(
    join(__dirname, '../../migraciones-pendientes/20261210130000_plan_vigente_unico_por_venta/migration.sql'), 'utf-8',
);
const MENSAJE_PLAN_REEMPLAZADO_PAGO = 'El plan de pagos fue reemplazado mientras se registraba el pago. El pago no se registró: actualizá la página y revisá el plan vigente.';

let secuencia = 0;
const siguiente = () => ++secuencia;

const cronograma = (montos: string[], desde: number) => montos.map((monto, i) => ({
    numeroCuota: i + 1, tipoCuota: 'CUOTA', fechaVencimiento: new Date(desde + (i + 1) * MES).toISOString(), montoOriginal: Number(monto),
}));

/** Venta de 10.000 (reserva con seña de 1.000) y plan v1 de 9.000 en 2 cuotas vencidas, sin pagos. */
async function ventaConPlan() {
    const lote = await crearLote();
    await prisma.lote.update({ where: { id: lote.id }, data: { precio: D(10000) } });
    const cliente = await crearPersona();
    await createReserva({ moneda: 'ARS',
        fechaReserva: new Date().toISOString(), loteId: lote.id, clienteId: cliente.id, numero: `R-${siguiente()}`,
        fechaFinReserva: new Date(Date.now() + 15 * DIA).toISOString(), ofertaInicial: 10000, sena: 1000,
    }, ADMIN);
    const venta = await createVenta({ moneda: 'ARS',
        loteId: lote.id, compradorId: cliente.id, numero: `V-${siguiente()}`, fechaVenta: new Date().toISOString(), monto: 10000, tipoPago: 'CUOTAS',
    } as any);
    const desde = Date.now() - 3 * MES;
    const plan = await createPlanPagoInicial(venta.id, {
        nombre: 'Plan inicial', tipoFinanciacion: 'CUOTAS_FIJAS', moneda: 'ARS', cantidadCuotas: 2, montoTotalPlanificado: 9000,
        fechaInicio: new Date(desde).toISOString(), cuotas: cronograma(['4500.00', '4500.00'], desde),
    } as any);
    return { ventaId: venta.id, planId: plan!.id, cuota1Id: plan!.cuotas[0].id };
}

const corregir = (ventaId: number, planId: number, montoNuevo = 11000, montoEsperado = 10000) => () => corregirMontoVenta(ventaId, {
    nombre: 'Plan corregido', tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: 1, fechaInicio: new Date().toISOString(),
    cuotas: cronograma([String(montoNuevo - 1000)], Date.now()), montoEsperado, montoNuevo, planVigenteEsperadoId: planId,
    motivo: 'Monto mal cargado',
} as any);

const bloquearVenta = (ventaId: number) => (tx: typeof prisma) =>
    tx.$queryRaw`SELECT "id" FROM "Venta" WHERE "id" = ${ventaId} FOR UPDATE`;

/**
 * Lanza `primera`, espera a que quede bloqueada detrás del lock retenido, lanza `segunda`, espera a
 * que también quede bloqueada y libera: confirman en ese orden.
 */
async function enOrden<A, B>(ventaId: number, primera: () => Promise<A>, segunda: () => Promise<B>) {
    const lock = retenerLock(bloquearVenta(ventaId));
    await lock.tomado;
    const p1 = resultado(primera());
    await esperarBloqueados(1);
    const p2 = resultado(segunda());
    await esperarBloqueados(2);
    lock.liberar();
    await lock.terminado;
    return [await p1, await p2] as const;
}

async function estado(ventaId: number) {
    const [venta, planes, correcciones, pagos, cuotas] = await Promise.all([
        prisma.venta.findUniqueOrThrow({ where: { id: ventaId } }),
        prisma.planPago.findMany({ where: { ventaId }, orderBy: { version: 'asc' } }),
        prisma.correccionMontoVenta.findMany({ where: { ventaId } }),
        prisma.pagoRegistrado.findMany({ where: { ventaId } }),
        prisma.cuotaPlanPago.findMany({ where: { planPago: { ventaId } }, orderBy: { id: 'asc' } }),
    ]);
    return {
        monto: venta.monto.toFixed(2), estado: venta.estado, estadoCobro: venta.estadoCobro,
        planes: planes.map((p) => [p.version, p.esVigente, p.origen]), correcciones: correcciones.length, pagos: pagos.length,
        recargos: cuotas.filter((c) => c.montoRecargoManual.gt(0)).length,
    };
}

const UNA_CORRECCION = { monto: '11000.00', planes: [[1, false, 'INICIAL'], [2, true, 'CORRECCION_MONTO']], correcciones: 1 };
const SIN_CORRECCION = { monto: '10000.00', planes: [[1, true, 'INICIAL']], correcciones: 0 };
const rechazo = (statusCode: number, message?: string) => ({ ok: false, error: { statusCode, ...(message ? { message } : {}) } });

beforeEach(async () => {
    await resetDb();
    // El DO $$ … $$ y el CREATE UNIQUE INDEX van por separado (Prisma no ejecuta varias sentencias juntas).
    const corte = SQL_INDICE.search(/^CREATE UNIQUE INDEX/m);
    await prisma.$executeRawUnsafe(SQL_INDICE.slice(0, corte));
    await prisma.$executeRawUnsafe(SQL_INDICE.slice(corte));
});

afterEach(async () => {
    await prisma.$executeRawUnsafe(`DROP INDEX IF EXISTS "public"."${INDICE}"`);
});

afterAll(async () => {
    await prisma.$disconnect();
});

describe('corrección de monto concurrente (índice de plan vigente único aplicado)', () => {
    test('el índice candidato está aplicado durante estas pruebas', async () => {
        const [{ existe }] = await prisma.$queryRaw<Array<{ existe: boolean }>>`
            SELECT EXISTS (SELECT 1 FROM pg_indexes WHERE indexname = ${INDICE}) AS existe`;
        expect(existe).toBe(true);
    });

    test('dos correcciones del mismo monto: la segunda ve el monto y el plan nuevos y responde 409', async () => {
        const { ventaId, planId } = await ventaConPlan();

        const [a, b] = await enOrden(ventaId, corregir(ventaId, planId, 11000), corregir(ventaId, planId, 12000));

        expect(a.ok).toBe(true);
        expect(b).toMatchObject(rechazo(409, MENSAJE_CORRECCION_MONTO_DESACTUALIZADA));
        expect(await estado(ventaId)).toMatchObject(UNA_CORRECCION);
    });

    test.each(['correccion', 'pago'])('corrección y pago (%s primero)', async (primero) => {
        const { ventaId, planId, cuota1Id } = await ventaConPlan();
        const pagar = () => registrarPagoEnVenta(ventaId, { cuotaId: cuota1Id, fechaPago: new Date().toISOString(), monto: 500, medioPago: 'EFECTIVO' });

        const [r1, r2] = primero === 'correccion'
            ? await enOrden(ventaId, corregir(ventaId, planId), pagar)
            : await enOrden(ventaId, pagar, corregir(ventaId, planId));

        expect(r1.ok).toBe(true);
        if (primero === 'correccion') {
            expect(r2).toMatchObject(rechazo(409, MENSAJE_PLAN_REEMPLAZADO_PAGO));
            expect(await estado(ventaId)).toMatchObject({ ...UNA_CORRECCION, pagos: 0 });
        } else {
            expect(r2).toMatchObject(rechazo(409, MENSAJE_CORRECCION_MONTO_CON_PAGOS));
            expect(await estado(ventaId)).toMatchObject({ ...SIN_CORRECCION, pagos: 1, estadoCobro: 'EN_CURSO' });
        }
    });

    test.each(['correccion', 'recargo'])('corrección y recargo (%s primero)', async (primero) => {
        const { ventaId, planId, cuota1Id } = await ventaConPlan();
        const recargar = () => aplicarRecargoManualEnVenta(ventaId, { cuotaId: cuota1Id, montoRecargo: 300 });

        const [r1, r2] = primero === 'correccion'
            ? await enOrden(ventaId, corregir(ventaId, planId), recargar)
            : await enOrden(ventaId, recargar, corregir(ventaId, planId));

        expect(r1.ok).toBe(true);
        if (primero === 'correccion') {
            expect(r2).toMatchObject(rechazo(409));
            expect(await estado(ventaId)).toMatchObject({ ...UNA_CORRECCION, recargos: 0 });
        } else {
            expect(r2).toMatchObject(rechazo(409, MENSAJE_CORRECCION_MONTO_CON_RECARGOS));
            expect(await estado(ventaId)).toMatchObject({ ...SIN_CORRECCION, recargos: 1 });
        }
    });

    test.each(['correccion', 'reemplazo'])('corrección de monto y corrección de cuotas (%s primero)', async (primero) => {
        const { ventaId, planId } = await ventaConPlan();
        const reemplazar = () => reemplazarPlanPagoVigente(ventaId, {
            nombre: 'Cuotas corregidas', tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: 1, fechaInicio: new Date().toISOString(),
            cuotas: cronograma(['9000.00'], Date.now()), planVigenteEsperadoId: planId, origen: 'CORRECCION', motivo: 'Cuotas mal cargadas',
        } as any);

        const [r1, r2] = primero === 'correccion'
            ? await enOrden(ventaId, corregir(ventaId, planId), reemplazar)
            : await enOrden(ventaId, reemplazar, corregir(ventaId, planId));

        expect(r1.ok).toBe(true);
        if (primero === 'correccion') {
            expect(r2).toMatchObject(rechazo(409, MENSAJE_PLAN_REEMPLAZO_DESACTUALIZADO));
            expect(await estado(ventaId)).toMatchObject(UNA_CORRECCION);
        } else {
            expect(r2).toMatchObject(rechazo(409, MENSAJE_CORRECCION_MONTO_DESACTUALIZADA));
            expect(await estado(ventaId)).toMatchObject({ monto: '10000.00', planes: [[1, false, 'INICIAL'], [2, true, 'CORRECCION']], correcciones: 0 });
        }
    });

    test.each([
        ['cancelación', 'CANCELADA', { estado: 'CANCELADA', fechaCancelacion: new Date().toISOString(), motivoCancelacion: 'Desistió' }],
        ['paso a boleto', 'CON_BOLETO', { estado: 'CON_BOLETO' }],
    ])('corrección y %s, en los dos órdenes', async (_op, estadoFinal, cambio) => {
        for (const primero of ['correccion', 'estado']) {
            const { ventaId, planId } = await ventaConPlan();
            const cambiarEstado = () => updateVenta(ventaId, cambio as any);

            const [r1, r2] = primero === 'correccion'
                ? await enOrden(ventaId, corregir(ventaId, planId), cambiarEstado)
                : await enOrden(ventaId, cambiarEstado, corregir(ventaId, planId));

            expect(r1.ok).toBe(true);
            if (primero === 'correccion') {
                // La corrección ocurrió con la venta INICIADA; el cambio de estado la conserva.
                expect(r2.ok).toBe(true);
                expect(await estado(ventaId)).toMatchObject({ ...UNA_CORRECCION, estado: estadoFinal });
            } else {
                expect(r2).toMatchObject(rechazo(409, MENSAJE_CORRECCION_MONTO_ESTADO));
                expect(await estado(ventaId)).toMatchObject({ ...SIN_CORRECCION, estado: estadoFinal });
            }
        }
    });

    test('corrección y edición del monto por PUT /ventas: el PUT sigue rechazado con plan vigente, en los dos órdenes', async () => {
        for (const primero of ['correccion', 'put']) {
            const { ventaId, planId } = await ventaConPlan();
            const editar = () => updateVenta(ventaId, { monto: 12000 } as any);

            const [r1, r2] = primero === 'correccion'
                ? await enOrden(ventaId, corregir(ventaId, planId), editar)
                : await enOrden(ventaId, editar, corregir(ventaId, planId));

            const put = primero === 'correccion' ? r2 : r1;
            const correccion = primero === 'correccion' ? r1 : r2;
            expect(put).toMatchObject(rechazo(409, MENSAJE_MONTO_CON_PLAN_VIGENTE));
            expect(correccion.ok).toBe(true);
            expect(await estado(ventaId)).toMatchObject(UNA_CORRECCION);
        }
    });

    test('corrección y edición ordinaria (estado de cobro manual): confirman las dos y vale la última', async () => {
        for (const primero of ['correccion', 'put']) {
            const { ventaId, planId } = await ventaConPlan();
            const editar = () => updateVenta(ventaId, { estadoCobro: 'EN_CURSO' } as any);

            const [r1, r2] = primero === 'correccion'
                ? await enOrden(ventaId, corregir(ventaId, planId), editar)
                : await enOrden(ventaId, editar, corregir(ventaId, planId));

            expect([r1.ok, r2.ok]).toEqual([true, true]);
            // La corrección recalcula el estado de cobro (sin pagos: PENDIENTE), también sobre un valor
            // manual; una edición manual posterior lo vuelve a fijar.
            expect(await estado(ventaId)).toMatchObject({
                ...UNA_CORRECCION, estadoCobro: primero === 'correccion' ? 'EN_CURSO' : 'PENDIENTE',
            });
        }
    });
});

// Punto 3 de las comprobaciones de cierre (AI-063): el boleto o la escritura quedan operativos cuando se
// registra la fila de `archivos` (alta o restauración), no cuando se sube el objeto al storage. Ese
// registro toma el lock de la venta, así que la corrección de monto y el documento confirman en el
// orden del lock: la corrección que llega después ve el documento y se rechaza, y un documento que
// llega durante una corrección queda registrado después de ella.
describe('corrección de monto y documentos contractuales', () => {
    /** Registra la fila del documento como lo hace la subida, sin tocar el storage. */
    const registrarDocumento = (ventaId: number, loteId: number, tipo: 'BOLETO' | 'ESCRITURA' = 'BOLETO') => () =>
        saveFileMetadata({
            filename: `${tipo.toLowerCase()}.pdf`, url: `lote-${loteId}/${tipo}/venta-${ventaId}/doc.pdf`, tipo,
            idLoteAsociado: loteId, ventaId,
        } as any);
    const loteDe = async (ventaId: number) => (await prisma.venta.findUniqueOrThrow({ where: { id: ventaId } })).loteId;

    test('documento registrado antes: la corrección, que relee con la venta bloqueada, lo ve y se rechaza', async () => {
        for (const tipo of ['BOLETO', 'ESCRITURA'] as const) {
            const { ventaId, planId } = await ventaConPlan();
            const [documento, correccion] = await enOrden(ventaId, registrarDocumento(ventaId, await loteDe(ventaId), tipo), corregir(ventaId, planId));

            expect(documento.ok).toBe(true);
            expect(correccion).toMatchObject(rechazo(409, MENSAJE_CORRECCION_MONTO_CON_DOCUMENTO));
            expect(await estado(ventaId)).toMatchObject(SIN_CORRECCION);
        }
    });

    test('documento restaurado antes: la corrección lo ve y se rechaza', async () => {
        const { ventaId, planId } = await ventaConPlan();
        const doc = await registrarDocumento(ventaId, await loteDe(ventaId))();
        await prisma.archivos.update({ where: { id: doc.id }, data: { estadoOperativo: 'ELIMINADO', fechaBaja: new Date() } });

        const [restaurado, correccion] = await enOrden(ventaId, () => restoreFileById(doc.id), corregir(ventaId, planId));

        expect(restaurado.ok).toBe(true);
        expect(correccion).toMatchObject(rechazo(409, MENSAJE_CORRECCION_MONTO_CON_DOCUMENTO));
        expect(await estado(ventaId)).toMatchObject(SIN_CORRECCION);
    });

    test('la corrección que toma primero la venta confirma antes de restaurar la escritura', async () => {
        const { ventaId, planId } = await ventaConPlan();
        const doc = await registrarDocumento(ventaId, await loteDe(ventaId), 'ESCRITURA')();
        await prisma.archivos.update({ where: { id: doc.id }, data: { estadoOperativo: 'ELIMINADO', fechaBaja: new Date() } });

        const [correccion, restaurado] = await enOrden(ventaId, corregir(ventaId, planId), () => restoreFileById(doc.id));

        expect(correccion.ok).toBe(true);
        expect(restaurado).toMatchObject({ ok: true, value: { estadoOperativo: 'OPERATIVO', fechaBaja: null } });
        expect(await estado(ventaId)).toMatchObject(UNA_CORRECCION);
    });

    test('documento que llega durante una corrección ya validada: queda registrado después de que la corrección confirma', async () => {
        const { ventaId, planId } = await ventaConPlan();
        const loteId = await loteDe(ventaId);
        const orden: string[] = [];
        // Retiene el plan vigente: la corrección toma la venta, valida (sin documentos) y queda esperando
        // para cerrar el plan, con la venta todavía bloqueada.
        const lock = retenerLock((tx) => tx.$queryRaw`SELECT "id" FROM "PlanPago" WHERE "id" = ${planId} FOR UPDATE`);
        await lock.tomado;
        const correccion = resultado(corregir(ventaId, planId)().then((v) => { orden.push('correccion'); return v; }));
        await esperarBloqueados(1);
        const documento = resultado(registrarDocumento(ventaId, loteId)().then((v) => { orden.push('documento'); return v; }));
        // El documento espera el lock de la venta (o, sin coordinación, confirma ya).
        await Promise.race([documento, resultado(esperarBloqueados(2))]);
        lock.liberar();
        await lock.terminado;

        expect((await correccion).ok).toBe(true);
        expect((await documento).ok).toBe(true);
        expect(orden).toEqual(['correccion', 'documento']);
        expect(await estado(ventaId)).toMatchObject(UNA_CORRECCION);
    });

    test('corrección confirmada antes: el documento se registra después sin reglas nuevas', async () => {
        const { ventaId, planId } = await ventaConPlan();
        const [correccion, documento] = await enOrden(ventaId, corregir(ventaId, planId), registrarDocumento(ventaId, await loteDe(ventaId)));

        expect(correccion.ok).toBe(true);
        expect(documento.ok).toBe(true);
        expect(await estado(ventaId)).toMatchObject(UNA_CORRECCION);
    });
});
