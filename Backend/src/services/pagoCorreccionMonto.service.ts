// Corrección del monto de una venta (AI-063, RN-008, M2): operación explícita, solo INICIADA, sin
// pagos ni recargos y con el plan en la moneda de la venta (AI-071). Cambia el monto, cierra el plan
// vigente y crea la versión siguiente sobre el nuevo capital (monto − seña), y registra la corrección.
// Con la seña en otra moneda (AI-080) no se resta (senaConsiderada = 0) y el importe del plan nuevo lo
// determina el operador (`montoTotalPlanificado`, opción C de la revisión del PR #459): positivo y sin
// superar el monto nuevo. Sin tipo de cambio, el sistema no puede saber cuánto de la seña cubre la venta.
// PUT /ventas sigue sin cambiar el monto con un plan vigente en la moneda de la venta.
import type { Prisma } from '@prisma/client';
import { Decimal } from '../generated/prisma/runtime/library';
import { z } from 'zod';
import prisma from '../config/prisma';
import { createPlanPagoSchema, corregirMontoVentaSchema } from '../validations/pago.validation';
import {
  PLAN_INCLUDE,
  type PagoUserContext,
  assertFinanciacionSinRevision,
  capitalCorreccionAdmisible,
  planVigenteUnico,
  calcularEstadoCobroVenta,
  conConflictoDeUnicidad,
  toNum,
} from './pago.shared';
import { cerrarPlanYCrearVersion, conflicto, respuestaPlanNuevo } from './pagoPlanReemplazo.service';
import { bloquearVenta } from './ventaLock';

export type CorregirMontoPayload = z.infer<typeof corregirMontoVentaSchema>;

export const MENSAJE_CORRECCION_MONTO_ESTADO =
  'Solo se puede corregir el monto de una venta INICIADA: con boleto, escriturada o cancelada, el monto ya forma parte de una operación formalizada. No se hicieron cambios.';
export const MENSAJE_CORRECCION_MONTO_DESACTUALIZADA =
  'El monto de la venta o su plan vigente cambiaron mientras se preparaba la corrección. Actualizá la página y revisá los datos antes de volver a intentarlo. No se hicieron cambios.';
export const MENSAJE_CORRECCION_MONTO_SIN_PLAN =
  'La venta no tiene un plan de pagos vigente: el monto se edita desde la venta. No se hicieron cambios.';
export const MENSAJE_CORRECCION_MONTO_CON_PAGOS =
  'La venta tiene pagos registrados: su monto ya no se puede corregir. No se hicieron cambios.';
export const MENSAJE_CORRECCION_MONTO_CON_RECARGOS =
  'El plan de pagos tiene recargos aplicados (en esta o en una versión anterior): el monto ya no se puede corregir. No se hicieron cambios.';
export const MENSAJE_CORRECCION_MONTO_CON_DOCUMENTO =
  'La venta tiene un boleto o una escritura cargados: el monto forma parte de un documento contractual y no se corrige desde acá. No se hicieron cambios.';
export const MENSAJE_CORRECCION_MONTO_IGUAL =
  'El monto nuevo es igual al actual: no hay nada que corregir.';
export const MENSAJE_CORRECCION_MONTO_CAPITAL =
  'El monto nuevo debe ser mayor que la seña de la reserva: el capital a financiar tiene que ser positivo.';
export const MENSAJE_CORRECCION_MONTO_IMPORTE_REQUERIDO =
  'La seña está en otra moneda que la venta y no se descuenta: indicá el importe del nuevo plan (montoTotalPlanificado). No se hicieron cambios.';
export const MENSAJE_CORRECCION_MONTO_IMPORTE_MAYOR =
  'El importe del nuevo plan no puede superar el monto nuevo de la venta. No se hicieron cambios.';
export const MENSAJE_CORRECCION_MONTO_IMPORTE_CALCULADO =
  'El importe del nuevo plan lo calcula el servidor (monto nuevo − seña): no se indica en la corrección. No se hicieron cambios.';

function errorCon(statusCode: number, mensaje: string): Error & { statusCode?: number } {
  const error = new Error(mensaje) as Error & { statusCode?: number };
  error.statusCode = statusCode;
  return error;
}

/**
 * Condiciones de elegibilidad que dependen de datos de la venta (las mismas que decide la operación
 * bajo el lock). El contexto de pagos las usa para habilitar el formulario; el servidor las vuelve a
 * evaluar siempre con la venta bloqueada.
 */
/**
 * AI-071: la corrección recalcula el plan como monto nuevo − seña, importes de la moneda de la venta.
 * Con el plan en otra moneda no hay tipo de cambio para hacerlo: se rechaza con este motivo.
 */
export function mensajeCorreccionMontoMonedaDistinta(monedaPlan: string, monedaVenta: string): string {
  return `El plan está en ${monedaPlan} y la venta en ${monedaVenta}: corregí el monto de la venta y, si hace falta, reemplazá el plan. No se hicieron cambios.`;
}

export async function motivoNoCorregibleMonto(
  db: Prisma.TransactionClient,
  ventaId: number,
  venta: { estado: string; estadoOperativo: string; moneda: string }
): Promise<string | null> {
  if (venta.estadoOperativo === 'ELIMINADO') return 'La venta está eliminada';
  if (venta.estado !== 'INICIADA') return MENSAJE_CORRECCION_MONTO_ESTADO;
  const [plan, pagos, recargos, documentos] = await Promise.all([
    db.planPago.findFirst({ where: { ventaId, esVigente: true }, select: { id: true, moneda: true } }),
    db.pagoRegistrado.count({ where: { ventaId } }),
    db.cuotaPlanPago.count({ where: { planPago: { ventaId }, montoRecargoManual: { gt: 0 } } }),
    db.archivos.count({ where: { ventaId, tipo: { in: ['BOLETO', 'ESCRITURA'] }, estadoOperativo: 'OPERATIVO' } }),
  ]);
  if (!plan) return MENSAJE_CORRECCION_MONTO_SIN_PLAN;
  if (plan.moneda !== venta.moneda) return mensajeCorreccionMontoMonedaDistinta(plan.moneda, venta.moneda);
  if (pagos > 0) return MENSAJE_CORRECCION_MONTO_CON_PAGOS;
  if (recargos > 0) return MENSAJE_CORRECCION_MONTO_CON_RECARGOS;
  if (documentos > 0) return MENSAJE_CORRECCION_MONTO_CON_DOCUMENTO;
  return null;
}

/**
 * Corrige el monto de una venta y crea la versión siguiente del plan (origen CORRECCION_MONTO).
 *
 * Todo ocurre en una transacción con la venta bloqueada (ver ventaLock.ts; orden venta → plan/cuotas,
 * sin tomar el lote): se relee estado, monto, seña, moneda y plan vigente; se verifica que no haya
 * pagos (en toda la venta), recargos (en ninguna versión) ni boleto o escritura cargados y que la base
 * de la financiación sea coherente; se valida el cronograma contra el capital nuevo; y recién entonces
 * se actualiza el monto, se cierra el plan, se crean el plan nuevo y sus cuotas, se registra la
 * corrección y se recalcula el estado de cobro. Cualquier error revierte todo.
 *
 * No modifica la reserva (oferta, seña, cliente): la oferta aceptada queda como antecedente y el
 * historial de correcciones explica la diferencia con el monto actual.
 */
export async function corregirMontoVenta(ventaId: number, payload: CorregirMontoPayload, user?: PagoUserContext) {
  const createdBy = user?.email ?? null;
  const ahora = new Date();

  const resultado = await conConflictoDeUnicidad(MENSAJE_CORRECCION_MONTO_DESACTUALIZADA, () => prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    const venta = await bloquearVenta(tx, ventaId);
    if (!venta) throw errorCon(404, 'Venta no encontrada');

    const noCorregible = await motivoNoCorregibleMonto(tx, ventaId, venta);
    // El estado se informa antes que la referencia desactualizada: es lo que el operador puede resolver.
    if (noCorregible === MENSAJE_CORRECCION_MONTO_ESTADO || noCorregible === 'La venta está eliminada') {
      throw conflicto(noCorregible);
    }

    const montoAnterior = new Decimal(venta.monto);
    // Con más de un plan vigente no se elige cuál corregir: M3 (revisión de #434).
    const planVigente = await planVigenteUnico(tx, ventaId, {
      select: { id: true, version: true, moneda: true, montoTotalPlanificado: true },
    });
    if (planVigente && (planVigente.id !== payload.planVigenteEsperadoId || !montoAnterior.equals(new Decimal(payload.montoEsperado)))) {
      throw conflicto(MENSAJE_CORRECCION_MONTO_DESACTUALIZADA);
    }
    if (noCorregible) throw conflicto(noCorregible);
    if (!planVigente) throw conflicto(MENSAJE_CORRECCION_MONTO_SIN_PLAN);

    const base = await assertFinanciacionSinRevision(tx, ventaId, montoAnterior, venta.moneda);
    // 0 si la venta no tiene seña o si está en otra moneda: no hay tipo de cambio para descontarla (AI-080).
    const sena = new Decimal(base.senaConsiderada);
    const montoNuevo = new Decimal(payload.montoNuevo);
    if (montoNuevo.equals(montoAnterior)) throw errorCon(400, MENSAJE_CORRECCION_MONTO_IGUAL);
    let capital: Decimal;
    if (base.senaEnOtraMoneda) {
      // Opción C (AI-080): lo determina el operador. Es un importe en la moneda de la venta y del plan:
      // se compara con el monto nuevo sin conversión. La seña no se resta ni se registra como considerada.
      if (payload.montoTotalPlanificado === undefined) throw errorCon(400, MENSAJE_CORRECCION_MONTO_IMPORTE_REQUERIDO);
      capital = new Decimal(payload.montoTotalPlanificado);
      if (!capitalCorreccionAdmisible(capital, montoNuevo)) throw errorCon(400, MENSAJE_CORRECCION_MONTO_IMPORTE_MAYOR);
    } else {
      // Sin seña o con la seña en la moneda de la venta: como hasta ahora, monto nuevo − seña.
      if (payload.montoTotalPlanificado !== undefined) throw errorCon(400, MENSAJE_CORRECCION_MONTO_IMPORTE_CALCULADO);
      capital = montoNuevo.minus(sena);
      if (capital.lte(0)) throw errorCon(400, MENSAJE_CORRECCION_MONTO_CAPITAL);
    }

    const cronograma = createPlanPagoSchema.safeParse({
      ...payload,
      moneda: planVigente.moneda,
      montoTotalPlanificado: capital.toNumber(),
    });
    if (!cronograma.success) {
      throw conflicto(cronograma.error.issues[0]?.message ?? 'El cronograma debe coincidir con el capital corregido');
    }

    await tx.venta.update({ where: { id: ventaId }, data: { monto: montoNuevo, updateAt: ahora } });

    const versionNueva = planVigente.version + 1;
    const { nuevo, cuotasNuevas, saldoPendienteNuevoPlan } = await cerrarPlanYCrearVersion(tx, {
      ventaId,
      planAnteriorId: planVigente.id,
      versionNueva,
      plan: cronograma.data,
      origen: 'CORRECCION_MONTO',
      motivo: payload.motivo,
      createdBy,
      ahora,
    });

    const correccion = await tx.correccionMontoVenta.create({
      data: {
        ventaId,
        montoAnterior,
        montoNuevo,
        senaConsiderada: sena,
        moneda: planVigente.moneda,
        versionAnterior: planVigente.version,
        versionNueva,
      },
    });

    const estadoCobro = await calcularEstadoCobroVenta(tx, ventaId, saldoPendienteNuevoPlan);
    await tx.venta.update({ where: { id: ventaId }, data: { estadoCobro, updateAt: ahora } });

    const planNuevo = await tx.planPago.findUniqueOrThrow({ where: { id: nuevo.id }, include: PLAN_INCLUDE });
    return { correccion, planNuevo, cuotasNuevas, planAnterior: planVigente, estadoCobro };
  }));

  const { correccion, planNuevo, planAnterior, estadoCobro } = resultado;
  return {
    correccion: {
      id: correccion.id,
      montoAnterior: toNum(correccion.montoAnterior),
      montoNuevo: toNum(correccion.montoNuevo),
      senaConsiderada: toNum(correccion.senaConsiderada),
      // Los de los planes que se cerraron y se crearon: con la seña en otra moneda no surgen de
      // monto − seña (AI-080).
      capitalAnterior: toNum(planAnterior.montoTotalPlanificado),
      capitalNuevo: toNum(planNuevo.montoTotalPlanificado),
      moneda: correccion.moneda,
      versionAnterior: correccion.versionAnterior,
      versionNueva: correccion.versionNueva,
    },
    planAnterior: { id: planAnterior.id, version: planAnterior.version, estadoPlan: 'REEMPLAZADO' as const },
    planNuevo: respuestaPlanNuevo(planNuevo),
    estadoCobro,
  };
}
