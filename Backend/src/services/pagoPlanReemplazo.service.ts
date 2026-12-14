// Reemplazo de plan vigente con pagos (I6): lógica aislada de pago.service.ts
import type { Prisma } from '@prisma/client';
import type { OrigenPlanPago } from '../generated/prisma';
import type { Decimal } from '../generated/prisma/runtime/library';
import { z } from 'zod';
import prisma from '../config/prisma';
import { calcularMontoFinanciado, estaCuotaVencida } from '../domain/pagoState/pagoState.rules';
import { createPlanPagoSchema, reemplazarPlanPagoSchema } from '../validations/pago.validation';
import {
  PLAN_INCLUDE,
  toNum,
  roundMoney2,
  type PagoUserContext,
  assertVentaAdmitePlanes,
  calcularEstadoCobroVenta,
  conConflictoDeUnicidad,
  assertFinanciacionSinRevision,
  planVigenteUnico,
} from './pago.shared';
import { bloquearVenta } from './ventaLock';

export type ReemplazarPlanPayload = z.infer<typeof reemplazarPlanPagoSchema>;

export const MENSAJE_PLAN_REEMPLAZO_DESACTUALIZADO =
  'El plan de pagos ya no es el que se estaba reemplazando: otra operación lo modificó. Actualizá la página y revisá el plan vigente antes de volver a intentarlo.';
export const MENSAJE_CORRECCION_CON_PAGOS =
  'La venta tiene pagos registrados: la nueva versión del plan es una refinanciación del saldo, no una corrección. Elegí "Refinanciación" e indicá el motivo. No se hicieron cambios.';
export const MENSAJE_SALDO_REEMPLAZO_CAMBIO =
  'El saldo pendiente del plan cambió mientras se preparaba el reemplazo (se registró un pago o un recargo). Actualizá la página y revisá el saldo antes de volver a intentarlo.';

export function conflicto(mensaje: string): Error & { statusCode?: number } {
  const error = new Error(mensaje) as Error & { statusCode?: number };
  error.statusCode = 409;
  return error;
}

/**
 * Saldo que refinancia un reemplazo: Σ exigible de las cuotas del plan (con recargos) − Σ pagos
 * imputados a él. El contexto de pagos lo expone como `planificacion.saldoReemplazo` para que el
 * formulario use el mismo importe que valida el servidor.
 */
export async function calcularSaldoPendienteRealPlan(
  planPagoId: number,
  tx: Prisma.TransactionClient
): Promise<number> {
  const [aggCuotas, aggPagos] = await Promise.all([
    tx.cuotaPlanPago.aggregate({
      where: { planPagoId },
      _sum: { montoTotalExigible: true },
    }),
    tx.pagoRegistrado.aggregate({
      where: { planPagoId },
      _sum: { monto: true },
    }),
  ]);
  const sumExigible = toNum(aggCuotas._sum.montoTotalExigible ?? 0);
  const sumPagos = toNum(aggPagos._sum.monto ?? 0);
  return roundMoney2(sumExigible - sumPagos);
}

function normalizarCuotasPlanResponse(cuotas: any[], ahora: Date) {
  return cuotas.map((c) => {
    const saldo = toNum(c.saldoPendiente);
    return {
      ...c,
      montoOriginal: toNum(c.montoOriginal),
      montoRecargoManual: toNum(c.montoRecargoManual),
      montoTotalExigible: toNum(c.montoTotalExigible),
      montoPagado: toNum(c.montoPagado),
      saldoPendiente: saldo,
      estaVencida: estaCuotaVencida(c.fechaVencimiento, saldo, ahora),
    };
  });
}

export type DatosNuevaVersion = z.infer<typeof createPlanPagoSchema>;

/**
 * Cierra el plan vigente (REEMPLAZADO) y crea la versión siguiente con sus cuotas, su origen y su
 * motivo (AI-063). Solo se llama dentro de una transacción con la venta bloqueada, después de validar
 * el cronograma contra el importe que corresponda (saldo real o capital corregido). No toca pagos,
 * recargos ni cuotas del plan anterior: quedan como historial.
 */
export async function cerrarPlanYCrearVersion(
  tx: Prisma.TransactionClient,
  args: {
    ventaId: number;
    planAnteriorId: number;
    versionNueva: number;
    plan: DatosNuevaVersion;
    origen: Exclude<OrigenPlanPago, 'INICIAL'>;
    motivo: string;
    createdBy: string | null;
    ahora: Date;
  }
) {
  const { ventaId, planAnteriorId, versionNueva, plan: v, origen, motivo: motivoRecibido, createdBy, ahora } = args;
  // El contrato HTTP ya lo exige (Zod); esta guarda cubre llamadas internas: sin motivo no hay versión.
  const motivo = motivoRecibido?.trim();
  if (!motivo) {
    const error = new Error('El motivo es obligatorio: indicá por qué se crea la nueva versión del plan') as any;
    error.statusCode = 400;
    throw error;
  }
  // Escritura condicionada a que siga vigente (defensa: el lock de la venta ya lo garantiza).
  const { count: reemplazado } = await tx.planPago.updateMany({
    where: { id: planAnteriorId, esVigente: true },
    data: { estadoPlan: 'REEMPLAZADO', esVigente: false, updateAt: ahora },
  });
  if (reemplazado !== 1) {
    throw conflicto(MENSAJE_PLAN_REEMPLAZO_DESACTUALIZADO);
  }

  const nuevo = await tx.planPago.create({
    data: {
      ventaId,
      nombre: v.nombre,
      estadoPlan: 'VIGENTE',
      tipoFinanciacion: v.tipoFinanciacion as any,
      moneda: v.moneda as any,
      cantidadCuotas: v.cantidadCuotas,
      montoTotalPlanificado: v.montoTotalPlanificado,
      montoFinanciado: calcularMontoFinanciado(v.montoTotalPlanificado, v.montoAnticipo ?? 0),
      montoAnticipo: v.montoAnticipo ?? 0,
      fechaInicio: new Date(v.fechaInicio),
      version: versionNueva,
      esVigente: true,
      descripcion: v.descripcion ?? null,
      observaciones: v.observaciones ?? null,
      createdBy,
      origen,
      motivo,
    },
  });

  await tx.cuotaPlanPago.createMany({
    data: v.cuotas.map((c) => ({
      planPagoId: nuevo.id,
      numeroCuota: c.numeroCuota,
      tipoCuota: c.tipoCuota as any,
      fechaVencimiento: new Date(c.fechaVencimiento),
      montoOriginal: c.montoOriginal,
      montoRecargoManual: 0,
      montoTotalExigible: c.montoOriginal,
      montoPagado: 0,
      saldoPendiente: c.montoOriginal,
      estadoCuota: 'PENDIENTE' as const,
      descripcion: c.descripcion ?? null,
    })),
  });

  const cuotasNuevas = await tx.cuotaPlanPago.findMany({
    where: { planPagoId: nuevo.id },
    orderBy: { numeroCuota: 'asc' },
  });
  const saldoPendienteNuevoPlan = cuotasNuevas.reduce(
    (acc: number, c: { saldoPendiente: Decimal | number }) => acc + toNum(c.saldoPendiente),
    0
  );
  return { nuevo, cuotasNuevas, saldoPendienteNuevoPlan };
}

export function respuestaPlanNuevo(planNuevo: any) {
  return {
    id: planNuevo.id,
    nombre: planNuevo.nombre,
    estadoPlan: planNuevo.estadoPlan,
    tipoFinanciacion: planNuevo.tipoFinanciacion,
    moneda: planNuevo.moneda,
    cantidadCuotas: planNuevo.cantidadCuotas,
    montoTotalPlanificado: toNum(planNuevo.montoTotalPlanificado),
    montoFinanciado: toNum(planNuevo.montoFinanciado),
    montoAnticipo: toNum(planNuevo.montoAnticipo),
    fechaInicio: planNuevo.fechaInicio,
    version: planNuevo.version,
    descripcion: planNuevo.descripcion,
    observaciones: planNuevo.observaciones,
    createdAt: planNuevo.createdAt,
    createdBy: planNuevo.createdBy,
    origen: planNuevo.origen,
    motivo: planNuevo.motivo,
  };
}

/**
 * Reemplaza el plan vigente: cierra el plan actual (REEMPLAZADO), crea versión+1 con el cronograma
 * validado contra el saldo pendiente real (Σ exigible − Σ pagos del plan, recargos incluidos).
 *
 * R-14 (aprobado, AI-063): también sin pagos en el plan vigente. Es la forma de corregir un plan mal
 * cargado: el plan original queda como historial (REEMPLAZADO, con cuotas, vencimientos y recargos) y
 * el nuevo refinancia el mismo saldo; los recargos no se pierden porque forman parte del exigible.
 * No hay edición ni borrado de planes. Se rechaza si la base de la financiación no es coherente
 * (`evaluarBaseFinanciacion`): el saldo a refinanciar no puede determinarse con seguridad.
 *
 * Origen y motivo (AI-063): el operador elige CORRECCION o REFINANCIACION e indica el motivo. Con
 * pagos registrados en la venta (en cualquier versión) solo REFINANCIACION; se decide bajo el lock.
 * La etiqueta no cambia el importe: ambas refinancian el mismo saldo real.
 *
 * #399: el reemplazo identifica el plan que el operador estaba viendo (`planVigenteEsperadoId`) y se
 * decide con la venta bloqueada (ver ventaLock.ts), igual que pagos, recargos y alta de plan. Bajo el
 * lock se relee el plan vigente y se recalcula el saldo real:
 * - si el plan ya no es el esperado (otro reemplazo confirmó antes) → 409, sin escrituras;
 * - si el saldo cambió desde la lectura previa (un pago o un recargo confirmó antes) → 409: el
 *   cronograma recibido se armó sobre un saldo que ya no existe;
 * - un pago que llega después espera al reemplazo y, al encontrar su cuota fuera del plan vigente,
 *   responde 409 (pago.service.ts).
 * El plan anterior, sus cuotas y sus pagos quedan como historial, sin modificar importes.
 */
export async function reemplazarPlanPagoVigente(
  ventaId: number,
  payload: ReemplazarPlanPayload,
  user?: PagoUserContext
) {
  const venta = await prisma.venta.findUnique({
    where: { id: ventaId },
    select: { id: true, estado: true, estadoOperativo: true, monto: true, moneda: true },
  });

  if (!venta) {
    const error = new Error('Venta no encontrada') as Error & { statusCode?: number };
    error.statusCode = 404;
    throw error;
  }

  if (venta.estadoOperativo === 'ELIMINADO') {
    const error = new Error('La venta está eliminada') as Error & { statusCode?: number };
    error.statusCode = 409;
    throw error;
  }
  assertVentaAdmitePlanes(venta);

  // Con más de un plan vigente no se elige cuál reemplazar: M3 (revisión de #434).
  const planVigente = await planVigenteUnico(prisma, ventaId, {
    select: {
      id: true,
      version: true,
      moneda: true,
      nombre: true,
      estadoPlan: true,
    },
  });

  if (!planVigente) {
    const error = new Error('La venta no tiene un plan vigente para reemplazar') as Error & {
      statusCode?: number;
    };
    error.statusCode = 409;
    throw error;
  }

  // Solicitud preparada sobre otro plan (formulario abierto antes de un reemplazo confirmado por otra
  // operación): no reemplaza silenciosamente un plan distinto del que el operador estaba viendo.
  if (payload.planVigenteEsperadoId !== planVigente.id) {
    throw conflicto(MENSAJE_PLAN_REEMPLAZO_DESACTUALIZADO);
  }

  await assertFinanciacionSinRevision(prisma, ventaId, venta.monto, venta.moneda);

  if (payload.moneda != null && String(payload.moneda) !== planVigente.moneda) {
    const error = new Error('No se permite cambiar la moneda al reemplazar el plan') as Error & {
      statusCode?: number;
    };
    error.statusCode = 409;
    throw error;
  }

  const saldoPendienteReal = await calcularSaldoPendienteRealPlan(planVigente.id, prisma);
  if (saldoPendienteReal <= 0) {
    const error = new Error('El plan no puede reemplazarse porque no existe saldo pendiente') as Error & {
      statusCode?: number;
    };
    error.statusCode = 409;
    throw error;
  }

  const mergedForZod = {
    ...payload,
    moneda: planVigente.moneda,
    montoTotalPlanificado: saldoPendienteReal,
  };

  const zodResult = createPlanPagoSchema.safeParse(mergedForZod);
  if (!zodResult.success) {
    const first = zodResult.error.issues[0];
    const error = new Error(
      first?.message ?? 'El nuevo cronograma debe coincidir con el saldo pendiente real'
    ) as Error & { statusCode?: number };
    error.statusCode = 409;
    throw error;
  }

  const createdBy = user?.email ?? null;
  const planAnteriorId = planVigente.id;
  const versionAnterior = planVigente.version;
  const versionNueva = planVigente.version + 1;
  const ahora = new Date();

  const planAnteriorResumen = {
    id: planVigente.id,
    version: versionAnterior,
    nombre: planVigente.nombre,
    moneda: planVigente.moneda,
    estadoPlan: 'REEMPLAZADO' as const,
  };

  const txResult = await conConflictoDeUnicidad(MENSAJE_PLAN_REEMPLAZO_DESACTUALIZADO, () => prisma.$transaction(async (tx: Prisma.TransactionClient) => {
    // Venta bloqueada: ningún pago, recargo u otro reemplazo de esta venta confirma hasta que termine.
    const ventaBloqueada = await bloquearVenta(tx, ventaId);
    if (!ventaBloqueada) {
      const err = new Error('Venta no encontrada') as Error & { statusCode?: number };
      err.statusCode = 404;
      throw err;
    }
    if (ventaBloqueada.estadoOperativo === 'ELIMINADO') {
      throw conflicto('La venta está eliminada');
    }
    // Una cancelación confirmada mientras se esperaba el lock también impide el reemplazo.
    assertVentaAdmitePlanes(ventaBloqueada);

    const vigenteBloqueado = await planVigenteUnico(tx, ventaId, { select: { id: true } });
    if (vigenteBloqueado?.id !== planAnteriorId) {
      throw conflicto(MENSAJE_PLAN_REEMPLAZO_DESACTUALIZADO);
    }

    await assertFinanciacionSinRevision(tx, ventaId, ventaBloqueada.monto, ventaBloqueada.moneda);

    if (payload.origen === 'CORRECCION' && (await tx.pagoRegistrado.count({ where: { ventaId } })) > 0) {
      throw conflicto(MENSAJE_CORRECCION_CON_PAGOS);
    }

    const saldoTxn = await calcularSaldoPendienteRealPlan(planAnteriorId, tx);
    if (saldoTxn !== saldoPendienteReal) {
      throw conflicto(MENSAJE_SALDO_REEMPLAZO_CAMBIO);
    }

    const zodTxn = createPlanPagoSchema.safeParse({
      ...payload,
      moneda: planVigente.moneda,
      montoTotalPlanificado: saldoTxn,
    });
    if (!zodTxn.success) {
      const first = zodTxn.error.issues[0];
      const err = new Error(
        first?.message ?? 'El nuevo cronograma debe coincidir con el saldo pendiente real'
      ) as Error & { statusCode?: number };
      err.statusCode = 409;
      throw err;
    }
    const { nuevo, cuotasNuevas, saldoPendienteNuevoPlan } = await cerrarPlanYCrearVersion(tx, {
      ventaId,
      planAnteriorId,
      versionNueva,
      plan: zodTxn.data,
      origen: payload.origen,
      motivo: payload.motivo,
      createdBy,
      ahora,
    });

    const estadoCobro = await calcularEstadoCobroVenta(tx, ventaId, saldoPendienteNuevoPlan);

    await tx.venta.update({
      where: { id: ventaId },
      data: { estadoCobro, updateAt: ahora },
    });

    const planNuevo = await tx.planPago.findUnique({
      where: { id: nuevo.id },
      include: PLAN_INCLUDE,
    });

    return { planNuevo, cuotasNuevas, saldoUsado: saldoTxn };
  }));

  const { planNuevo, cuotasNuevas, saldoUsado } = txResult;
  if (!planNuevo) {
    const error = new Error('No se pudo recuperar el plan creado') as Error & { statusCode?: number };
    error.statusCode = 500;
    throw error;
  }

  const cuotasNorm = normalizarCuotasPlanResponse(cuotasNuevas, ahora);

  return {
    planAnterior: planAnteriorResumen,
    planNuevo: respuestaPlanNuevo(planNuevo),
    cuotas: cuotasNorm,
    saldoPendienteRealUsado: saldoUsado,
    versionAnterior,
    versionNueva,
    monedaAplicada: planVigente.moneda,
  };
}
