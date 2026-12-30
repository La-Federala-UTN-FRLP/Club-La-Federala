// Trazabilidad de versiones del plan, corrección de monto y financiaciones que requieren revisión
// (D3.2A, AI-063: M1, M2 y M3). PostgreSQL real, migraciones completas y services reales. Importes a
// escala 1:1000, como en finanzas.coherencia.int.test.ts.
//
// - Casos A–L: criterios de aceptación de la corrección de cuotas, la refinanciación y la corrección
//   de monto (sección 15 del pedido).
// - "Base de la financiación": los 12 casos de la detección con correcciones de monto (sección 9).
// - "Barreras de la base": lo que la migración garantiza aunque se escriba sin pasar por los services.
import { Prisma } from '../../src/generated/prisma';
import { createVenta, updateVenta } from '../../src/services/venta.service';
import { createReserva } from '../../src/services/reserva.service';
import {
    aplicarRecargoManualEnVenta, corregirMontoVenta, createPlanPagoInicial, getPagosContextByVentaId,
    reemplazarPlanPagoVigente, registrarPagoEnVenta,
} from '../../src/services/pago.service';
import { evaluarBaseFinanciacion, MENSAJE_FINANCIACION_REQUIERE_REVISION } from '../../src/services/pago.shared';
import { MENSAJE_CORRECCION_CON_PAGOS } from '../../src/services/pagoPlanReemplazo.service';
import {
    MENSAJE_CORRECCION_MONTO_CAPITAL, MENSAJE_CORRECCION_MONTO_CON_DOCUMENTO, MENSAJE_CORRECCION_MONTO_CON_PAGOS,
    MENSAJE_CORRECCION_MONTO_CON_RECARGOS, MENSAJE_CORRECCION_MONTO_DESACTUALIZADA, MENSAJE_CORRECCION_MONTO_ESTADO,
    MENSAJE_CORRECCION_MONTO_IGUAL, MENSAJE_CORRECCION_MONTO_SIN_PLAN,
} from '../../src/services/pagoCorreccionMonto.service';
import { getReporteVentas } from '../../src/services/reporte.service';
import { crearLote, crearPersona, prisma, resetDb, resultado } from './support/db';

const D = (v: Prisma.Decimal.Value) => new Prisma.Decimal(v);
const DIA = 24 * 60 * 60 * 1000;
const MES = 30 * DIA;
const ADMIN = { role: 'ADMINISTRADOR' };
const GESTOR = { role: 'GESTOR', email: 'gestor@federala.test' };

let secuencia = 0;
const siguiente = () => ++secuencia;

const inicio = (cuotas: number, vencidas: boolean) => (vencidas ? Date.now() - (cuotas + 1) * MES : Date.now());

function cronograma(montos: string[], vencidas = false) {
    const desde = inicio(montos.length, vencidas);
    return montos.map((monto, i) => ({
        numeroCuota: i + 1, tipoCuota: 'CUOTA', fechaVencimiento: new Date(desde + (i + 1) * MES).toISOString(),
        montoOriginal: Number(monto),
    }));
}

const suma = (montos: string[]) => montos.reduce((a, m) => a.plus(m), D(0)).toNumber();

const cuerpoPlan = (montos: string[], vencidas = false, nombre = 'Plan') => ({
    nombre, tipoFinanciacion: 'CUOTAS_FIJAS', cantidadCuotas: montos.length,
    fechaInicio: new Date(inicio(montos.length, vencidas)).toISOString(), cuotas: cronograma(montos, vencidas),
});

const planInicial = (montos: string[], vencidas = false) =>
    ({ ...cuerpoPlan(montos, vencidas, 'Plan inicial'), moneda: 'ARS', montoTotalPlanificado: suma(montos) }) as any;

const reemplazo = (
    planVigenteEsperadoId: number, montos: string[], origen: 'CORRECCION' | 'REFINANCIACION', motivo = 'Motivo de prueba', vencidas = false,
) => ({ ...cuerpoPlan(montos, vencidas, 'Plan nuevo'), planVigenteEsperadoId, origen, motivo }) as any;

const correccionMonto = (
    montoEsperado: number, montoNuevo: number, planVigenteEsperadoId: number, montos: string[], motivo = 'Monto mal cargado',
) => ({ ...cuerpoPlan(montos, false, 'Plan corregido'), montoEsperado, montoNuevo, planVigenteEsperadoId, motivo }) as any;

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
    return { ventaId: venta.id, reservaId: reserva.id, loteId: lote.id };
}

/** Venta de 10.000 con seña de 1.000 y plan v1 de 9.000 (2 cuotas) sin pagos. */
async function ventaConPlan(vencidas = false) {
    const datos = await ventaDesdeReserva('10000.00', 1000);
    const plan = await createPlanPagoInicial(datos.ventaId, planInicial(['4500.00', '4500.00'], vencidas), GESTOR);
    return { ...datos, planId: plan!.id, cuotas: plan!.cuotas };
}

const vigente = (ventaId: number) =>
    prisma.planPago.findFirstOrThrow({ where: { ventaId, esVigente: true }, include: { cuotas: { orderBy: { numeroCuota: 'asc' } } } });

const pagar = (ventaId: number, cuotaId: number, monto: number) =>
    registrarPagoEnVenta(ventaId, { cuotaId, fechaPago: new Date().toISOString(), monto, medioPago: 'EFECTIVO' });

const recargar = (ventaId: number, cuotaId: number, montoRecargo: number) =>
    aplicarRecargoManualEnVenta(ventaId, { cuotaId, montoRecargo });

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

const rechazo = (statusCode: number, message: string) => ({ ok: false, error: { statusCode, message } });

beforeEach(async () => {
    await resetDb();
});

afterAll(async () => {
    await prisma.$disconnect();
});

describe('Casos A–C — corrección y refinanciación con origen y motivo', () => {
    test('Caso A: corrección sin pagos con motivo; el responsable es el usuario autenticado, no el body', async () => {
        const { ventaId, planId } = await ventaConPlan();

        const r = await reemplazarPlanPagoVigente(
            ventaId, { ...reemplazo(planId, ['3000.00', '3000.00', '3000.00'], 'CORRECCION', '  Cuotas cargadas en 2 en vez de 3  '), createdBy: 'otro@federala.test' },
            GESTOR,
        );

        expect(r.planNuevo).toMatchObject({ version: 2, origen: 'CORRECCION', motivo: 'Cuotas cargadas en 2 en vez de 3', createdBy: GESTOR.email });
        const planes = await prisma.planPago.findMany({ where: { ventaId }, orderBy: { version: 'asc' } });
        expect(planes.map((p) => [p.version, p.origen, p.motivo, p.estadoPlan, p.montoTotalPlanificado.toFixed(2)])).toEqual([
            [1, 'INICIAL', null, 'REEMPLAZADO', '9000.00'],
            [2, 'CORRECCION', 'Cuotas cargadas en 2 en vez de 3', 'VIGENTE', '9000.00'],
        ]);
        // El historial expone origen, motivo, responsable y fechas de cada versión.
        const ctx = await getPagosContextByVentaId(ventaId);
        expect(ctx.planVigente).toMatchObject({ origen: 'CORRECCION', createdBy: GESTOR.email });
        expect(ctx.planesHistoricos[0]).toMatchObject({ version: 1, origen: 'INICIAL', motivo: null, createdBy: GESTOR.email });
        expect(ctx.planesHistoricos[0].updateAt).toBeInstanceOf(Date);
        expect(ctx.planificacion.origenesReemplazo).toEqual(['CORRECCION', 'REFINANCIACION']);
    });

    test('Caso B: refinanciación sin pagos; con un pago registrado solo se admite la refinanciación', async () => {
        const { ventaId, planId } = await ventaConPlan();
        const v2 = await reemplazarPlanPagoVigente(ventaId, reemplazo(planId, ['9000.00'], 'REFINANCIACION', 'Pedido del comprador'), GESTOR);
        expect(v2.planNuevo).toMatchObject({ origen: 'REFINANCIACION', motivo: 'Pedido del comprador' });

        await pagar(ventaId, v2.cuotas[0].id, 1000);
        expect((await getPagosContextByVentaId(ventaId)).planificacion.origenesReemplazo).toEqual(['REFINANCIACION']);
        const antes = await foto(ventaId);
        const corr = await resultado(reemplazarPlanPagoVigente(ventaId, reemplazo(v2.planNuevo.id, ['8000.00'], 'CORRECCION')));
        expect(corr).toMatchObject(rechazo(409, MENSAJE_CORRECCION_CON_PAGOS));
        expect(await foto(ventaId)).toEqual(antes);

        const v3 = await reemplazarPlanPagoVigente(ventaId, reemplazo(v2.planNuevo.id, ['4000.00', '4000.00'], 'REFINANCIACION'));
        expect(v3.planNuevo).toMatchObject({ version: 3, origen: 'REFINANCIACION', montoTotalPlanificado: 8000 });
    });

    test('Caso C: corrección con recargos de 300: refinancia 9.300 y la etiqueta no cambia el importe', async () => {
        const { ventaId, planId, cuotas } = await ventaConPlan(true);
        await recargar(ventaId, cuotas[0].id, 300);

        const sinRecargo = await resultado(reemplazarPlanPagoVigente(ventaId, reemplazo(planId, ['9000.00'], 'CORRECCION')));
        expect(sinRecargo).toMatchObject({ ok: false, error: { statusCode: 409 } });
        const r = await reemplazarPlanPagoVigente(ventaId, reemplazo(planId, ['4650.00', '4650.00'], 'CORRECCION'));

        expect(r).toMatchObject({ saldoPendienteRealUsado: 9300, planNuevo: { origen: 'CORRECCION', montoTotalPlanificado: 9300 } });
        expect(await revision(ventaId)).toEqual({ requiereRevision: false, causa: null });
    });
});

describe('Casos D–F — corrección de monto', () => {
    test('Caso D: 10.000 → 11.000 con seña de 1.000: plan nuevo de 10.000, trazado y sin marcar revisión', async () => {
        const { ventaId, planId } = await ventaConPlan();
        const reservaAntes = await prisma.reserva.findUniqueOrThrow({ where: { ventaId } });

        const r = await corregirMontoVenta(ventaId, correccionMonto(10000, 11000, planId, ['5000.00', '5000.00'], '  Precio acordado mal cargado  '), GESTOR);

        expect(r.correccion).toMatchObject({
            montoAnterior: 10000, montoNuevo: 11000, senaConsiderada: 1000, capitalAnterior: 9000, capitalNuevo: 10000,
            moneda: 'ARS', versionAnterior: 1, versionNueva: 2,
        });
        expect(r.planNuevo).toMatchObject({ version: 2, origen: 'CORRECCION_MONTO', motivo: 'Precio acordado mal cargado', createdBy: GESTOR.email, montoTotalPlanificado: 10000 });
        expect(r.estadoCobro).toBe('PENDIENTE');
        const despues = await foto(ventaId);
        expect(despues.venta.monto.toFixed(2)).toBe('11000.00');
        expect(despues.planes.map((p) => [p.version, p.estadoPlan, p.origen])).toEqual([[1, 'REEMPLAZADO', 'INICIAL'], [2, 'VIGENTE', 'CORRECCION_MONTO']]);
        // La reserva consumida no cambia: oferta, seña y cliente quedan como antecedente.
        expect(despues.reserva).toEqual(reservaAntes);

        const ctx = await getPagosContextByVentaId(ventaId);
        expect(ctx.planificacion).toMatchObject({ montoVenta: 11000, saldoAPlanificar: 10000, requiereRevision: false, causaRevision: null });
        expect(ctx.resumen).toMatchObject({ saldoPendienteTotal: 10000, montoTotalPagado: 1000, montoTotalPlanificado: 11000 });
        expect(ctx.correccionesMonto).toEqual([expect.objectContaining({
            montoAnterior: 10000, montoNuevo: 11000, senaConsiderada: 1000, planAnteriorId: planId, planNuevoId: r.planNuevo.id,
            motivo: 'Precio acordado mal cargado', createdBy: GESTOR.email,
        })]);
        // El reporte de ventas usa el monto corregido.
        const dia = (desplazamiento: number) => new Date(Date.now() + desplazamiento * DIA).toISOString().slice(0, 10);
        const reporte = await getReporteVentas({ desde: dia(-1), hasta: dia(1), moneda: 'ARS' });
        expect(reporte.filas.find((f) => f.ventaId === ventaId)?.monto).toBe('11000.00');
    });

    test('Caso E: dos correcciones seguidas (10.000 → 11.000 → 8.000): el plan vigente financia 7.000', async () => {
        const { ventaId, planId } = await ventaConPlan();
        const d = await corregirMontoVenta(ventaId, correccionMonto(10000, 11000, planId, ['10000.00']));
        const e = await corregirMontoVenta(ventaId, correccionMonto(11000, 8000, d.planNuevo.id, ['3500.00', '3500.00']));

        expect(e.correccion).toMatchObject({ montoAnterior: 11000, montoNuevo: 8000, capitalNuevo: 7000, versionAnterior: 2, versionNueva: 3 });
        expect((await prisma.venta.findUniqueOrThrow({ where: { id: ventaId } })).monto.toFixed(2)).toBe('8000.00');
        expect(await revision(ventaId)).toEqual({ requiereRevision: false, causa: null });
    });

    test('Caso F: después de una corrección de monto, pago, recargo y refinanciación funcionan', async () => {
        const { ventaId, planId } = await ventaConPlan();
        const d = await corregirMontoVenta(ventaId, {
            ...correccionMonto(10000, 11000, planId, ['5000.00', '5000.00']), ...cuerpoPlan(['5000.00', '5000.00'], true),
        });
        expect(d.planNuevo.version).toBe(2);
        const [c1, c2] = (await vigente(ventaId)).cuotas;

        await pagar(ventaId, c1.id, 2000);
        await recargar(ventaId, c2.id, 500);
        const v3 = await reemplazarPlanPagoVigente(ventaId, reemplazo(d.planNuevo.id, ['8500.00'], 'REFINANCIACION'));

        expect(v3.saldoPendienteRealUsado).toBe(8500);
        expect(await prisma.venta.findUniqueOrThrow({ where: { id: ventaId } })).toMatchObject({ estadoCobro: 'EN_CURSO' });
        expect(await revision(ventaId)).toEqual({ requiereRevision: false, causa: null });
    });
});

describe('Casos G–I — elegibilidad de la corrección de monto', () => {
    test('Caso G: un pago en una versión anterior impide corregir el monto (409, sin escrituras)', async () => {
        const { ventaId, cuotas } = await ventaConPlan();
        await pagar(ventaId, cuotas[0].id, 1000);
        const v2 = await reemplazarPlanPagoVigente(ventaId, reemplazo((await vigente(ventaId)).id, ['8000.00'], 'REFINANCIACION'));
        const antes = await foto(ventaId);

        const r = await resultado(corregirMontoVenta(ventaId, correccionMonto(10000, 11000, v2.planNuevo.id, ['10000.00'])));

        expect(r).toMatchObject(rechazo(409, MENSAJE_CORRECCION_MONTO_CON_PAGOS));
        expect(await foto(ventaId)).toEqual(antes);
        expect((await getPagosContextByVentaId(ventaId)).planificacion.correccionMonto)
            .toEqual({ habilitada: false, motivoNoHabilitada: MENSAJE_CORRECCION_MONTO_CON_PAGOS });
    });

    test('Caso H: un recargo en una versión anterior impide corregir el monto (409, sin escrituras)', async () => {
        const { ventaId, planId, cuotas } = await ventaConPlan(true);
        await recargar(ventaId, cuotas[0].id, 300);
        const v2 = await reemplazarPlanPagoVigente(ventaId, reemplazo(planId, ['9300.00'], 'CORRECCION'));
        const antes = await foto(ventaId);

        const r = await resultado(corregirMontoVenta(ventaId, correccionMonto(10000, 11000, v2.planNuevo.id, ['10000.00'])));

        expect(r).toMatchObject(rechazo(409, MENSAJE_CORRECCION_MONTO_CON_RECARGOS));
        expect(await foto(ventaId)).toEqual(antes);
    });

    test.each([
        ['CON_BOLETO', async (id: number) => { await updateVenta(id, { estado: 'CON_BOLETO' } as any); }],
        ['ESCRITURADO', async (id: number) => {
            await updateVenta(id, { estado: 'CON_BOLETO' } as any);
            await updateVenta(id, { estado: 'ESCRITURADO', fechaEscrituraReal: new Date().toISOString() } as any);
        }],
        ['CANCELADA', async (id: number) => {
            await updateVenta(id, { estado: 'CANCELADA', fechaCancelacion: new Date().toISOString(), motivoCancelacion: 'Desistió' } as any);
        }],
    ])('Caso I: venta %s → 409 sin escrituras', async (_estado, llevar) => {
        const { ventaId, planId } = await ventaConPlan();
        await llevar(ventaId);
        const antes = await foto(ventaId);

        const r = await resultado(corregirMontoVenta(ventaId, correccionMonto(10000, 11000, planId, ['10000.00'])));

        expect(r).toMatchObject(rechazo(409, MENSAJE_CORRECCION_MONTO_ESTADO));
        expect(await foto(ventaId)).toEqual(antes);
    });

    test('Caso I: venta eliminada, sin plan o con boleto cargado → 409 sin escrituras', async () => {
        const eliminada = await ventaConPlan();
        await prisma.venta.update({ where: { id: eliminada.ventaId }, data: { estadoOperativo: 'ELIMINADO' } });
        expect(await resultado(corregirMontoVenta(eliminada.ventaId, correccionMonto(10000, 11000, eliminada.planId, ['10000.00']))))
            .toMatchObject(rechazo(409, 'La venta está eliminada'));

        const sinPlan = await ventaDesdeReserva('10000.00', 1000);
        expect(await resultado(corregirMontoVenta(sinPlan.ventaId, correccionMonto(10000, 11000, 1, ['10000.00']))))
            .toMatchObject(rechazo(409, MENSAJE_CORRECCION_MONTO_SIN_PLAN));

        const conBoleto = await ventaConPlan();
        await prisma.archivos.create({
            data: { nombreArchivo: 'boleto.pdf', linkArchivo: 'archivos/boleto.pdf', tipo: 'BOLETO', idLoteAsociado: conBoleto.loteId, ventaId: conBoleto.ventaId },
        });
        const antes = await foto(conBoleto.ventaId);
        expect(await resultado(corregirMontoVenta(conBoleto.ventaId, correccionMonto(10000, 11000, conBoleto.planId, ['10000.00']))))
            .toMatchObject(rechazo(409, MENSAJE_CORRECCION_MONTO_CON_DOCUMENTO));
        expect(await foto(conBoleto.ventaId)).toEqual(antes);
    });

    test('Caso I: referencias desactualizadas, monto igual, capital no positivo y cronograma que no suma → sin escrituras', async () => {
        const { ventaId, planId } = await ventaConPlan();
        const antes = await foto(ventaId);
        const casos: Array<[any, number, string | undefined]> = [
            [correccionMonto(9999, 11000, planId, ['10000.00']), 409, MENSAJE_CORRECCION_MONTO_DESACTUALIZADA],
            [correccionMonto(10000, 11000, planId + 100, ['10000.00']), 409, MENSAJE_CORRECCION_MONTO_DESACTUALIZADA],
            [correccionMonto(10000, 10000, planId, ['9000.00']), 400, MENSAJE_CORRECCION_MONTO_IGUAL],
            [correccionMonto(10000, 1000, planId, ['1.00']), 400, MENSAJE_CORRECCION_MONTO_CAPITAL],
            [correccionMonto(10000, 11000, planId, ['11000.00']), 409, undefined],
        ];
        for (const [cuerpo, statusCode, message] of casos) {
            const r = await resultado(corregirMontoVenta(ventaId, cuerpo));
            expect(r).toMatchObject({ ok: false, error: { statusCode, ...(message ? { message } : {}) } });
        }
        expect(await foto(ventaId)).toEqual(antes);
    });
});

describe('Casos J–L — revisión, atomicidad e historial', () => {
    test('responsable: email del usuario autenticado, conservado tras cambiar su email o eliminarlo (cierre, punto 6)', async () => {
        const usuario = await prisma.user.create({
            data: { username: `gestor${siguiente()}`, password: 'x', role: 'GESTOR', email: `gestor${siguiente()}@federala.test` },
        });
        const { ventaId, planId } = await ventaConPlan();
        const r = await corregirMontoVenta(ventaId, correccionMonto(10000, 11000, planId, ['10000.00']), { email: usuario.email, role: 'GESTOR' });

        await prisma.user.update({ where: { id: usuario.id }, data: { email: 'otro@federala.test' } });
        expect((await prisma.planPago.findUniqueOrThrow({ where: { id: r.planNuevo.id } })).createdBy).toBe(usuario.email);
        await prisma.user.delete({ where: { id: usuario.id } });
        expect((await prisma.planPago.findUniqueOrThrow({ where: { id: r.planNuevo.id } })).createdBy).toBe(usuario.email);
        const { correccionesMonto } = await getPagosContextByVentaId(ventaId);
        expect(correccionesMonto).toEqual([expect.objectContaining({ createdBy: usuario.email, motivo: 'Monto mal cargado' })]);
    });

    test('Caso J: financiación inconsistente → pago, recargo, reemplazo y corrección de monto rechazados sin escrituras; la consulta sigue', async () => {
        // Plan inicial heredado sobre el monto bruto (10.000) con seña aparte de 1.000.
        const { ventaId } = await ventaDesdeReserva('10000.00', 1000);
        const plan = await prisma.planPago.create({
            data: {
                ventaId, nombre: 'Plan heredado', estadoPlan: 'VIGENTE', tipoFinanciacion: 'CUOTAS_FIJAS', moneda: 'ARS',
                cantidadCuotas: 2, montoTotalPlanificado: D(10000), montoFinanciado: D(10000), fechaInicio: new Date(Date.now() - 3 * MES),
                version: 1, esVigente: true,
                cuotas: { create: cronograma(['5000.00', '5000.00'], true).map((c) => ({
                    numeroCuota: c.numeroCuota, tipoCuota: 'CUOTA', fechaVencimiento: new Date(c.fechaVencimiento),
                    montoOriginal: D(c.montoOriginal), montoTotalExigible: D(c.montoOriginal), saldoPendiente: D(c.montoOriginal),
                    estadoCuota: 'PENDIENTE',
                })) },
            },
            include: { cuotas: { orderBy: { numeroCuota: 'asc' } } },
        });
        await prisma.venta.update({ where: { id: ventaId }, data: { estadoCobro: 'EN_CURSO' } });
        const antes = await foto(ventaId);

        const intentos: Array<() => Promise<unknown>> = [
            () => pagar(ventaId, plan.cuotas[0].id, 1000),
            () => recargar(ventaId, plan.cuotas[0].id, 300),
            () => reemplazarPlanPagoVigente(ventaId, reemplazo(plan.id, ['10000.00'], 'REFINANCIACION')),
            () => corregirMontoVenta(ventaId, correccionMonto(10000, 11000, plan.id, ['10000.00'])),
        ];
        for (const intento of intentos) {
            expect(await resultado(intento())).toMatchObject(rechazo(409, MENSAJE_FINANCIACION_REQUIERE_REVISION));
        }
        // Sin escrituras y sin tocar el estado de cobro (ni cancelar la venta).
        expect(await foto(ventaId)).toEqual(antes);
        const ctx = await getPagosContextByVentaId(ventaId);
        expect(ctx.planificacion).toMatchObject({
            requiereRevision: true, causaRevision: 'PLAN_INICIAL_NO_COINCIDE',
            correccionMonto: { habilitada: false, motivoNoHabilitada: MENSAJE_FINANCIACION_REQUIERE_REVISION },
        });
    });

    describe('Caso K: una falla en el medio revierte todo', () => {
        afterEach(async () => {
            for (const tabla of ['CorreccionMontoVenta', 'CuotaPlanPago']) {
                await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS "test_falla_k" ON "${tabla}"`);
            }
            await prisma.$executeRawUnsafe('DROP FUNCTION IF EXISTS "test_falla_k"()');
        });

        test.each(['CuotaPlanPago', 'CorreccionMontoVenta'])('falla al insertar en %s: monto, planes, cuotas y estado de cobro quedan como antes', async (tabla) => {
            const { ventaId, planId } = await ventaConPlan();
            const antes = await foto(ventaId);
            await prisma.$executeRawUnsafe(`CREATE FUNCTION "test_falla_k"() RETURNS trigger LANGUAGE plpgsql AS $$
                BEGIN RAISE EXCEPTION 'falla forzada (caso K)'; END $$`);
            await prisma.$executeRawUnsafe(`CREATE TRIGGER "test_falla_k" BEFORE INSERT ON "${tabla}" FOR EACH ROW EXECUTE FUNCTION "test_falla_k"()`);

            expect((await resultado(corregirMontoVenta(ventaId, correccionMonto(10000, 11000, planId, ['10000.00'])))).ok).toBe(false);

            expect(await foto(ventaId)).toEqual(antes);
        });
    });

    test('Caso L: versión histórica sin origen ni motivo: se muestra como tal, no marca revisión y no bloquea operaciones', async () => {
        const { ventaId, planId } = await ventaConPlan();
        const v2 = await reemplazarPlanPagoVigente(ventaId, reemplazo(planId, ['9000.00'], 'REFINANCIACION'));
        // Simula una versión anterior a la migración: el UPDATE no pasa por el trigger de altas.
        await prisma.$executeRaw`UPDATE "PlanPago" SET "origen" = NULL, "motivo" = NULL WHERE "id" = ${v2.planNuevo.id}`;

        const ctx = await getPagosContextByVentaId(ventaId);
        expect(ctx.planVigente).toMatchObject({ version: 2, origen: null, motivo: null });
        expect(ctx.planificacion).toMatchObject({ requiereRevision: false, causaRevision: null });
        await pagar(ventaId, (await vigente(ventaId)).cuotas[0].id, 1000);
        const v3 = await reemplazarPlanPagoVigente(ventaId, reemplazo(v2.planNuevo.id, ['8000.00'], 'REFINANCIACION'));
        expect(v3.planNuevo).toMatchObject({ version: 3, origen: 'REFINANCIACION' });
    });
});

describe('Base de la financiación con correcciones de monto (sección 9)', () => {
    const base = async (ventaId: number) => {
        const venta = await prisma.venta.findUniqueOrThrow({ where: { id: ventaId } });
        const b = await evaluarBaseFinanciacion(prisma, ventaId, venta.monto, venta.moneda);
        return { coherente: b.coherente, causa: b.causa };
    };
    const COHERENTE = { coherente: true, causa: null };
    const INCONSISTENTE = { coherente: false, causa: 'CORRECCION_MONTO_INCONSISTENTE' };

    test('1. sin correcciones, 2. aumento y 3. reducción: coherentes', async () => {
        const sin = await ventaConPlan();
        const aumento = await ventaConPlan();
        await corregirMontoVenta(aumento.ventaId, correccionMonto(10000, 12000, aumento.planId, ['11000.00']));
        const reduccion = await ventaConPlan();
        await corregirMontoVenta(reduccion.ventaId, correccionMonto(10000, 7000, reduccion.planId, ['6000.00']));

        expect(await base(sin.ventaId)).toEqual(COHERENTE);
        expect(await base(aumento.ventaId)).toEqual(COHERENTE);
        expect(await base(reduccion.ventaId)).toEqual(COHERENTE);
    });

    test('4. dos correcciones consecutivas y 5. corrección de monto seguida de una corrección de cuotas: coherentes', async () => {
        const { ventaId, planId } = await ventaConPlan();
        const c1 = await corregirMontoVenta(ventaId, correccionMonto(10000, 11000, planId, ['10000.00']));
        const c2 = await corregirMontoVenta(ventaId, correccionMonto(11000, 12000, c1.planNuevo.id, ['11000.00']));
        expect(await base(ventaId)).toEqual(COHERENTE);

        await reemplazarPlanPagoVigente(ventaId, reemplazo(c2.planNuevo.id, ['5500.00', '5500.00'], 'CORRECCION'));
        expect(await base(ventaId)).toEqual(COHERENTE);
    });

    test('6. con pago, 7. con recargo y 8. con refinanciación posteriores: coherentes', async () => {
        const { ventaId, planId } = await ventaConPlan();
        await corregirMontoVenta(ventaId, { ...correccionMonto(10000, 11000, planId, ['5000.00', '5000.00']), ...cuerpoPlan(['5000.00', '5000.00'], true) });
        const [c1, c2] = (await vigente(ventaId)).cuotas;
        await pagar(ventaId, c1.id, 5000);
        expect(await base(ventaId)).toEqual(COHERENTE);
        await recargar(ventaId, c2.id, 250);
        expect(await base(ventaId)).toEqual(COHERENTE);
        await reemplazarPlanPagoVigente(ventaId, reemplazo((await vigente(ventaId)).id, ['5250.00'], 'REFINANCIACION'));
        expect(await base(ventaId)).toEqual(COHERENTE);
    });

    test.each([
        ['el monto de la venta no coincide con la última corrección', async (ventaId: number) => {
            await prisma.venta.update({ where: { id: ventaId }, data: { monto: D(11500) } });
        }],
        ['el plan nuevo no financia monto nuevo − seña', async (ventaId: number) => {
            await prisma.$executeRaw`UPDATE "PlanPago" SET "montoTotalPlanificado" = 10500 WHERE "ventaId" = ${ventaId} AND "version" = 2`;
        }],
        ['el registro usa otra moneda', async (ventaId: number) => {
            await prisma.correccionMontoVenta.updateMany({ where: { ventaId }, data: { moneda: 'USD' } });
        }],
        ['el registro apunta a una versión que no es una corrección de monto', async (ventaId: number) => {
            await prisma.$executeRaw`UPDATE "PlanPago" SET "origen" = 'REFINANCIACION', "motivo" = 'x' WHERE "ventaId" = ${ventaId} AND "version" = 2`;
        }],
        ['hay una versión CORRECCION_MONTO sin su registro', async (ventaId: number) => {
            await prisma.correccionMontoVenta.deleteMany({ where: { ventaId } });
            await prisma.venta.update({ where: { id: ventaId }, data: { monto: D(10000) } });
        }],
    ])('9. corrección incoherente construida en la base: %s → requiere revisión', async (_caso, romper) => {
        const { ventaId, planId } = await ventaConPlan();
        await corregirMontoVenta(ventaId, correccionMonto(10000, 11000, planId, ['10000.00']));
        await romper(ventaId);

        expect(await base(ventaId)).toEqual(INCONSISTENTE);
        expect(await resultado(pagar(ventaId, (await vigente(ventaId)).cuotas[0].id, 100)))
            .toMatchObject(rechazo(409, MENSAJE_FINANCIACION_REQUIERE_REVISION));
    });

    test('9. una segunda corrección que no parte del monto en que terminó la primera → requiere revisión', async () => {
        const { ventaId, planId } = await ventaConPlan();
        const c1 = await corregirMontoVenta(ventaId, correccionMonto(10000, 11000, planId, ['10000.00']));
        await corregirMontoVenta(ventaId, correccionMonto(11000, 12000, c1.planNuevo.id, ['11000.00']));
        await prisma.correccionMontoVenta.updateMany({ where: { ventaId, versionNueva: 3 }, data: { montoAnterior: D(10500) } });

        expect(await base(ventaId)).toEqual(INCONSISTENTE);
    });

    test('9. un registro inventado no oculta un monto editado sin corrección', async () => {
        // Monto editado a 12.000 por fuera de la operación y un registro 10.000 → 12.000 colgado de v1 → v2,
        // donde v2 es una refinanciación de 9.000: el registro no encaja con sus planes.
        const { ventaId, planId } = await ventaConPlan();
        await reemplazarPlanPagoVigente(ventaId, reemplazo(planId, ['9000.00'], 'REFINANCIACION'));
        await prisma.venta.update({ where: { id: ventaId }, data: { monto: D(12000) } });
        await prisma.correccionMontoVenta.create({
            data: { ventaId, montoAnterior: D(10000), montoNuevo: D(12000), senaConsiderada: D(1000), moneda: 'ARS', versionAnterior: 1, versionNueva: 2 },
        });

        expect(await base(ventaId)).toEqual(INCONSISTENTE);
    });

    test('10. plan inicial con la seña incluida y 11. seña modificada después de una corrección: requieren revisión', async () => {
        const conSena = await ventaDesdeReserva('10000.00', 1000);
        await prisma.planPago.create({
            data: {
                ventaId: conSena.ventaId, nombre: 'Heredado', estadoPlan: 'VIGENTE', tipoFinanciacion: 'CONTADO', moneda: 'ARS', cantidadCuotas: 1,
                montoTotalPlanificado: D(10000), montoFinanciado: D(10000), fechaInicio: new Date(), version: 1, esVigente: true,
            },
        });
        expect(await base(conSena.ventaId)).toEqual({ coherente: false, causa: 'PLAN_INICIAL_NO_COINCIDE' });

        const senaEditada = await ventaConPlan();
        await corregirMontoVenta(senaEditada.ventaId, correccionMonto(10000, 11000, senaEditada.planId, ['10000.00']));
        // Antes de AI-063 la seña de una reserva consumida se podía editar; hoy updateReserva lo rechaza.
        await prisma.reserva.update({ where: { id: senaEditada.reservaId }, data: { sena: D(1500) } });
        expect(await base(senaEditada.ventaId)).toEqual({ coherente: false, causa: 'PLAN_INICIAL_NO_COINCIDE' });
    });

    test('12. plan histórico sin origen ni motivo pero consistente: coherente', async () => {
        const { ventaId, planId } = await ventaConPlan();
        await reemplazarPlanPagoVigente(ventaId, reemplazo(planId, ['9000.00'], 'CORRECCION'));
        await prisma.$executeRaw`UPDATE "PlanPago" SET "origen" = NULL, "motivo" = NULL WHERE "ventaId" = ${ventaId}`;

        expect(await base(ventaId)).toEqual(COHERENTE);
    });
});

// Cierre de D3.2A, punto 4: cada versión que no es una corrección de monto refinancia el saldo real de
// la anterior (Σ exigible de sus cuotas − Σ pagos imputados a ella), que queda fijo al reemplazarla.
describe('Conservación del saldo entre versiones (cierre de D3.2A, punto 4)', () => {
    const base = async (ventaId: number) => {
        const venta = await prisma.venta.findUniqueOrThrow({ where: { id: ventaId } });
        const b = await evaluarBaseFinanciacion(prisma, ventaId, venta.monto, venta.moneda);
        return { coherente: b.coherente, causa: b.causa };
    };
    const COHERENTE = { coherente: true, causa: null };
    const NO_CONSERVA = { coherente: false, causa: 'REEMPLAZO_NO_CONSERVA_SALDO' };

    /** Venta de 10.000, seña 1.000, v1 de 9.000 con pagos de 3.000 y v2 de 6.000 (refinanciación correcta). */
    async function refinanciada() {
        const datos = await ventaConPlan(true);
        await pagar(datos.ventaId, datos.cuotas[0].id, 3000);
        const v2 = await reemplazarPlanPagoVigente(datos.ventaId, reemplazo(datos.planId, ['6000.00'], 'REFINANCIACION'));
        return { ...datos, v2Id: v2.planNuevo.id };
    }

    test('v1 $9.000, pagos $3.000, v2 $7.000 sin recargos que lo expliquen (histórico sin origen): requiere revisión y bloquea', async () => {
        const { ventaId, v2Id } = await refinanciada();
        expect(await base(ventaId)).toEqual(COHERENTE);
        // Como lo dejaba un dato heredado: v2 por 7.000, sin origen ni motivo.
        await prisma.$executeRaw`UPDATE "PlanPago" SET "montoTotalPlanificado" = 7000, "montoFinanciado" = 7000, "origen" = NULL, "motivo" = NULL WHERE "id" = ${v2Id}`;
        await prisma.$executeRaw`UPDATE "CuotaPlanPago" SET "montoOriginal" = 7000, "montoTotalExigible" = 7000, "saldoPendiente" = 7000 WHERE "planPagoId" = ${v2Id}`;
        const antes = await foto(ventaId);

        expect(await base(ventaId)).toEqual(NO_CONSERVA);
        expect(await revision(ventaId)).toEqual({ requiereRevision: true, causa: 'REEMPLAZO_NO_CONSERVA_SALDO' });
        const cuota = (await vigente(ventaId)).cuotas[0];
        expect(await resultado(pagar(ventaId, cuota.id, 100))).toMatchObject(rechazo(409, MENSAJE_FINANCIACION_REQUIERE_REVISION));
        expect(await resultado(reemplazarPlanPagoVigente(ventaId, reemplazo(v2Id, ['7000.00'], 'REFINANCIACION'))))
            .toMatchObject(rechazo(409, MENSAJE_FINANCIACION_REQUIERE_REVISION));
        expect(await foto(ventaId)).toEqual(antes);
        expect(await prisma.$queryRaw(DETECCION_REEMPLAZO_SIN_CONSERVACION)).toEqual([{ ventaId, planId: v2Id }]);
    });

    test('un pago imputado al plan anterior después de reemplazarlo (carrera previa a #399): requiere revisión', async () => {
        const { ventaId, cuotas } = await refinanciada();
        await prisma.pagoRegistrado.create({
            data: { ventaId, planPagoId: cuotas[0].planPagoId, cuotaId: cuotas[0].id, fechaPago: new Date(), monto: D(500), medioPago: 'EFECTIVO' },
        });

        expect(await base(ventaId)).toEqual(NO_CONSERVA);
    });

    test('sin falsos positivos: recargos trasladados una sola vez, reemplazos sucesivos y corrección de monto previa', async () => {
        // v1 9.000 vencida: pago 3.000 + recargo 300 → v2 6.300; pago 1.000 en v2 → v3 5.300.
        const sucesivos = await ventaConPlan(true);
        await pagar(sucesivos.ventaId, sucesivos.cuotas[0].id, 3000);
        await recargar(sucesivos.ventaId, sucesivos.cuotas[1].id, 300);
        const v2 = await reemplazarPlanPagoVigente(sucesivos.ventaId, reemplazo(sucesivos.planId, ['3150.00', '3150.00'], 'REFINANCIACION', 'Acuerdo', true));
        await pagar(sucesivos.ventaId, (await vigente(sucesivos.ventaId)).cuotas[0].id, 1000);
        await recargar(sucesivos.ventaId, (await vigente(sucesivos.ventaId)).cuotas[1].id, 200);
        await reemplazarPlanPagoVigente(sucesivos.ventaId, reemplazo(v2.planNuevo.id, ['5500.00'], 'REFINANCIACION'));
        expect(await base(sucesivos.ventaId)).toEqual(COHERENTE);

        // Corrección de monto (10.000 → 11.000) y después corrección de cuotas sin pagos y refinanciación con pago.
        const conMonto = await ventaConPlan();
        const c = await corregirMontoVenta(conMonto.ventaId, { ...correccionMonto(10000, 11000, conMonto.planId, ['5000.00', '5000.00']), ...cuerpoPlan(['5000.00', '5000.00'], true) });
        const v3 = await reemplazarPlanPagoVigente(conMonto.ventaId, reemplazo(c.planNuevo.id, ['5000.00', '5000.00'], 'CORRECCION', 'Fechas', true));
        await pagar(conMonto.ventaId, (await vigente(conMonto.ventaId)).cuotas[0].id, 2500);
        await reemplazarPlanPagoVigente(conMonto.ventaId, reemplazo(v3.planNuevo.id, ['7500.00'], 'REFINANCIACION'));
        expect(await base(conMonto.ventaId)).toEqual(COHERENTE);

        expect(await prisma.$queryRaw(DETECCION_REEMPLAZO_SIN_CONSERVACION)).toEqual([]);
    });
});

// Detección de solo lectura para #315 (AI-063), con las correcciones de monto como evidencia. Mismo
// texto que AI-063 ("Limitaciones"). No concilia ni modifica nada.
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

const DETECCION_CORRECCION_MONTO_INCONSISTENTE = Prisma.sql`
    WITH c AS (
        SELECT c.*,
               lag(c."montoNuevo") OVER (PARTITION BY c."ventaId" ORDER BY c."versionNueva") AS "montoPrevio",
               row_number() OVER (PARTITION BY c."ventaId" ORDER BY c."versionNueva" DESC) AS "desdeElFinal"
        FROM "CorreccionMontoVenta" c
    )
    SELECT c."ventaId" FROM c
    JOIN "Venta" v ON v."id" = c."ventaId"
    LEFT JOIN "Reserva" r ON r."ventaId" = c."ventaId"
    JOIN "PlanPago" pa ON pa."ventaId" = c."ventaId" AND pa."version" = c."versionAnterior"
    JOIN "PlanPago" pn ON pn."ventaId" = c."ventaId" AND pn."version" = c."versionNueva"
    WHERE (c."montoPrevio" IS NOT NULL AND abs(c."montoAnterior" - c."montoPrevio") > 0.01)
       OR abs(c."senaConsiderada" - greatest(coalesce(r."sena", 0), 0)) > 0.01
       OR c."moneda" <> pa."moneda" OR c."moneda" <> pn."moneda"
       OR pn."origen" IS DISTINCT FROM 'CORRECCION_MONTO'
       OR abs(pa."montoTotalPlanificado" - (c."montoAnterior" - c."senaConsiderada")) > 0.01
       OR abs(pn."montoTotalPlanificado" - (c."montoNuevo" - c."senaConsiderada")) > 0.01
       OR (c."desdeElFinal" = 1 AND abs(c."montoNuevo" - v."monto") > 0.01)
    UNION
    SELECT p."ventaId" FROM "PlanPago" p
    WHERE p."origen" = 'CORRECCION_MONTO'
      AND NOT EXISTS (SELECT 1 FROM "CorreccionMontoVenta" c WHERE c."ventaId" = p."ventaId" AND c."versionNueva" = p."version")
    ORDER BY 1`;

// Versión que no es corrección de monto y no financia el saldo de la anterior (cierre de D3.2A, punto 4).
const DETECCION_REEMPLAZO_SIN_CONSERVACION = Prisma.sql`
    WITH saldo AS (
        SELECT p."id", p."ventaId", p."version", p."montoTotalPlanificado",
               coalesce((SELECT sum(c."montoTotalExigible") FROM "CuotaPlanPago" c WHERE c."planPagoId" = p."id"), 0)
             - coalesce((SELECT sum(g."monto") FROM "PagoRegistrado" g WHERE g."planPagoId" = p."id"), 0) AS "saldo"
        FROM "PlanPago" p
    )
    SELECT n."ventaId", n."id" AS "planId"
    FROM saldo n
    JOIN saldo a ON a."ventaId" = n."ventaId" AND a."version" = n."version" - 1
    WHERE NOT EXISTS (SELECT 1 FROM "CorreccionMontoVenta" c WHERE c."ventaId" = n."ventaId" AND c."versionNueva" = n."version")
      AND abs(n."montoTotalPlanificado" - a."saldo") > 0.01
    ORDER BY 1, 2`;

describe('#315 — detección con correcciones de monto', () => {
    test('no lista las correcciones legítimas; lista el plan que no cierra y la corrección que no encaja', async () => {
        const legitima = await ventaConPlan();
        const c = await corregirMontoVenta(legitima.ventaId, correccionMonto(10000, 11000, legitima.planId, ['10000.00']));
        await corregirMontoVenta(legitima.ventaId, correccionMonto(11000, 8000, c.planNuevo.id, ['7000.00']));

        const montoEditado = await ventaConPlan();
        await prisma.venta.update({ where: { id: montoEditado.ventaId }, data: { monto: D(12000) } });

        const rota = await ventaConPlan();
        await corregirMontoVenta(rota.ventaId, correccionMonto(10000, 11000, rota.planId, ['10000.00']));
        await prisma.venta.update({ where: { id: rota.ventaId }, data: { monto: D(11500) } });

        expect(await prisma.$queryRaw(DETECCION_PLAN_INICIAL_SIN_CIERRE))
            .toEqual([{ ventaId: montoEditado.ventaId, planId: montoEditado.planId }]);
        expect(await prisma.$queryRaw(DETECCION_CORRECCION_MONTO_INCONSISTENTE)).toEqual([{ ventaId: rota.ventaId }]);
        // Las consultas coinciden con la regla del backend.
        expect((await revision(legitima.ventaId)).requiereRevision).toBe(false);
        expect(await revision(montoEditado.ventaId)).toEqual({ requiereRevision: true, causa: 'PLAN_INICIAL_NO_COINCIDE' });
        expect(await revision(rota.ventaId)).toEqual({ requiereRevision: true, causa: 'CORRECCION_MONTO_INCONSISTENTE' });
    });
});

describe('Barreras de la base (migración 20261211130000)', () => {
    const plan = (ventaId: number, version: number, extra: Record<string, unknown> = {}) => prisma.planPago.create({
        data: {
            ventaId, nombre: `v${version}`, estadoPlan: 'REEMPLAZADO', esVigente: false, tipoFinanciacion: 'CONTADO', moneda: 'ARS',
            cantidadCuotas: 1, montoTotalPlanificado: D(9000), montoFinanciado: D(9000), fechaInicio: new Date(), version, ...extra,
        } as any,
    });

    test('una versión nueva sin origen (backend anterior o carga directa) se rechaza; la versión 1 se marca INICIAL', async () => {
        const { ventaId } = await ventaDesdeReserva('10000.00', 1000);
        const v1 = await plan(ventaId, 1);
        expect(v1.origen).toBe('INICIAL');

        await expect(plan(ventaId, 2)).rejects.toThrow(/debe registrar su origen y motivo/);
        await expect(plan(ventaId, 2, { origen: 'CORRECCION' })).rejects.toThrow(/PlanPago_motivo_requerido_check/);
        await expect(plan(ventaId, 2, { origen: 'CORRECCION', motivo: '   ' })).rejects.toThrow(/PlanPago_motivo_requerido_check/);
        await expect(plan(ventaId, 2, { origen: 'INICIAL' })).rejects.toThrow(/PlanPago_origen_version_check/);
        expect(await prisma.planPago.count({ where: { ventaId } })).toBe(1);
    });

    test('matriz de origen y motivo (cierre de D3.2A, punto 1)', async () => {
        const nueva = async () => (await ventaDesdeReserva('10000.00', 1000)).ventaId;
        // Versión 1: sin origen → INICIAL; INICIAL explícito, permitido; cualquier otro origen, rechazado.
        expect((await plan(await nueva(), 1)).origen).toBe('INICIAL');
        expect((await plan(await nueva(), 1, { origen: 'INICIAL' })).origen).toBe('INICIAL');
        for (const origen of ['CORRECCION', 'REFINANCIACION', 'CORRECCION_MONTO']) {
            await expect(plan(await nueva(), 1, { origen, motivo: 'Motivo' })).rejects.toThrow(/PlanPago_origen_version_check/);
        }

        const ventaId = await nueva();
        await plan(ventaId, 1);
        // Versión posterior: INICIAL o sin origen, rechazadas; sin motivo o con motivo en blanco, rechazadas.
        await expect(plan(ventaId, 2, { origen: 'INICIAL' })).rejects.toThrow(/PlanPago_origen_version_check/);
        await expect(plan(ventaId, 2)).rejects.toThrow(/debe registrar su origen y motivo/);
        for (const origen of ['CORRECCION', 'REFINANCIACION', 'CORRECCION_MONTO']) {
            for (const motivo of [undefined, '', '   ', '\t\n  \r\n']) {
                await expect(plan(ventaId, 2, { origen, ...(motivo !== undefined ? { motivo } : {}) }))
                    .rejects.toThrow(/PlanPago_motivo_requerido_check/);
            }
        }
        const v2 = await plan(ventaId, 2, { origen: 'REFINANCIACION', motivo: 'Acuerdo de pago' });
        // Tampoco se puede dejar en blanco después.
        await expect(prisma.planPago.update({ where: { id: v2.id }, data: { motivo: '\n' } })).rejects.toThrow(/PlanPago_motivo_requerido_check/);

        // Fila histórica (anterior a la migración): sin origen ni motivo, se lee y se puede cerrar.
        await prisma.$executeRaw`UPDATE "PlanPago" SET "origen" = NULL, "motivo" = NULL WHERE "id" = ${v2.id}`;
        await prisma.planPago.update({ where: { id: v2.id }, data: { estadoPlan: 'REEMPLAZADO', esVigente: false, updateAt: new Date() } });
        expect(await prisma.planPago.findUniqueOrThrow({ where: { id: v2.id } })).toMatchObject({ origen: null, motivo: null, estadoPlan: 'REEMPLAZADO' });
        expect(await prisma.planPago.count({ where: { ventaId } })).toBe(2);
    });

    test('la corrección registrada exige planes de la misma venta y versiones consecutivas; no se borra en cascada', async () => {
        const { ventaId, planId } = await ventaConPlan();
        const otra = await ventaConPlan();
        await corregirMontoVenta(ventaId, correccionMonto(10000, 11000, planId, ['10000.00']));
        const fila = (extra: Record<string, unknown>) => prisma.correccionMontoVenta.create({
            data: { ventaId, montoAnterior: D(11000), montoNuevo: D(12000), senaConsiderada: D(1000), moneda: 'ARS', versionAnterior: 2, versionNueva: 3, ...extra } as any,
        });

        await expect(fila({})).rejects.toThrow(); // la versión 3 no existe en esta venta
        await expect(fila({ ventaId: otra.ventaId, versionAnterior: 1, versionNueva: 3 })).rejects.toThrow(/CorreccionMontoVenta_versiones_check/);
        await expect(fila({ versionAnterior: 1, versionNueva: 2 })).rejects.toThrow(); // planNuevo único
        // Sin cuotas que lo retengan, el plan sigue sin poder borrarse: lo referencia la corrección.
        await expect(prisma.$transaction(async (tx) => {
            await tx.cuotaPlanPago.deleteMany({ where: { planPagoId: planId } });
            await tx.planPago.delete({ where: { id: planId } });
        })).rejects.toThrow(/CorreccionMontoVenta/);
        expect(await prisma.correccionMontoVenta.count({ where: { ventaId } })).toBe(1);
    });
});
