// domain/loteState/loteState.rules.ts
// Funciones puras que calculan decisiones de estado (reglas de negocio)

import prisma from '../../config/prisma';
import { EstadoLote, EstadoPrioridad, EstadoReserva, EstadoVenta } from '../../generated/prisma';
import { ESTADO_LOTE_OP } from './loteState.types';

/**
 * Valida que el lote esté operativo para una operación específica
 * Bloquea NO_DISPONIBLE (y preparado para futuros bloqueos como ALQUILADO)
 */
export function assertLoteOperableFor(operation: string, loteEstado: EstadoLote | string): void {
  const estadoStr = typeof loteEstado === 'string' ? loteEstado : loteEstado;
  
  if (estadoStr === 'NO_DISPONIBLE' || estadoStr === ESTADO_LOTE_OP.NO_DISPONIBLE) {
    const err: any = new Error(`No se puede ${operation} sobre un lote NO DISPONIBLE`);
    err.status = 400;
    throw err;
  }
  
  // Preparado para futuros bloqueos (ej: ALQUILADO para ciertas operaciones)
  // if (estadoStr === 'ALQUILADO' && operation.includes('venta')) { ... }
}

/**
 * Reservas que ocupan comercialmente el lote: en negociación o aceptadas (ACTIVA, CONTRAOFERTA,
 * ACEPTADA) y no consumidas por una venta. Una reserva consumida (`ventaId` no nulo) es historial:
 * conserva su estado y su vínculo con la venta, pero no cuenta como vigente aunque la venta se haya
 * cancelado después (#395). Es el mismo criterio que ya usaban createVenta y el job de expiración.
 */
export const ESTADOS_RESERVA_OCUPA_LOTE: EstadoReserva[] = [
  EstadoReserva.ACTIVA,
  EstadoReserva.CONTRAOFERTA,
  EstadoReserva.ACEPTADA,
];

export function whereReservaOcupaLote(loteId: number, excluirReservaId?: number) {
  return {
    loteId,
    estado: { in: ESTADOS_RESERVA_OCUPA_LOTE },
    ventaId: null,
    ...(excluirReservaId !== undefined ? { id: { not: excluirReservaId } } : {}),
  };
}

/** Valida unicidad: solo puede haber 1 reserva vigente por lote (whereReservaOcupaLote). */
export async function assertReservaUnicaVigente(loteId: number): Promise<void> {
  const reservaVigente = await prisma.reserva.findFirst({
    where: whereReservaOcupaLote(loteId),
    select: { id: true, estado: true },
  });

  if (reservaVigente) {
    const err: any = new Error('Ya existe una reserva vigente para este lote');
    err.status = 409;
    throw err;
  }
}

/** Valida unicidad: solo puede haber 1 prioridad ACTIVA por lote, al menos definimos eso por ahora */
export async function assertPrioridadUnicaActiva(loteId: number): Promise<void> {
  const prioridadActiva = await prisma.prioridad.findFirst({
    where: {
      loteId: loteId,
      estado: EstadoPrioridad.ACTIVA,
    },
  });

  if (prioridadActiva) {
    const err: any = new Error('Ya existe una prioridad ACTIVA para este lote');
    err.status = 409;
    throw err;
  }
}

/**
 * Ventas que ocupan comercialmente el lote (R-05, recuperado en D2.2): en curso o escrituradas.
 * Una venta CANCELADA es historial. La baja lógica no cambia el estado comercial: una venta
 * escriturada dada de baja sigue indicando que el lote se vendió.
 */
export const ESTADOS_VENTA_OCUPA_LOTE: EstadoVenta[] = [
  EstadoVenta.INICIADA,
  EstadoVenta.CON_BOLETO,
  EstadoVenta.ESCRITURADO,
];

export function whereVentaOcupaLote(loteId: number, excluirVentaId?: number) {
  return {
    loteId,
    estado: { in: ESTADOS_VENTA_OCUPA_LOTE },
    ...(excluirVentaId !== undefined ? { id: { not: excluirVentaId } } : {}),
  };
}

/** Operaciones vigentes del lote, leídas con el lote bloqueado, que condicionan un cambio manual. */
export type OperacionesVigentesLote = {
  ventaOcupa: boolean;
  reservaOcupa: boolean;
  prioridadActiva: boolean;
  promocionActiva: boolean;
};

export type RechazoTransicionManual = { statusCode: 400 | 409; message: string };

/**
 * Cambio manual de estado desde el editor genérico de lotes (#396, R-01). Devuelve null si se
 * permite o el motivo del rechazo, con la operación que corresponde usar.
 *
 * - Disponible, No Disponible y Vendido son los estados que el editor ofrece; Reservado,
 *   En Promoción y Con Prioridad resultan de su operación (reserva, promoción, prioridad).
 * - Vendido exige una venta registrada que ocupe el lote (regla que el editor ya aplicaba).
 * - Disponible no puede dejar sin efecto una venta, una reserva vigente o una prioridad activa,
 *   ni una promoción activa de un lote En Promoción: cada una se termina con su operación.
 * - No Disponible se rige por updatedLote (venta en curso operativa → 409, bug QA 24) y por
 *   cancelActivesOnNoDisponible.
 */
export function evaluarTransicionManualLote(
  actual: EstadoLote,
  nuevo: EstadoLote,
  vigentes: OperacionesVigentesLote,
): RechazoTransicionManual | null {
  if (nuevo === actual) return null;

  switch (nuevo) {
    case EstadoLote.RESERVADO:
      return { statusCode: 400, message: 'El estado Reservado no se asigna desde el editor de lotes: se registra creando una reserva.' };
    case EstadoLote.EN_PROMOCION:
      return { statusCode: 400, message: 'El estado En Promoción no se asigna desde el editor de lotes: se registra aplicando una promoción.' };
    case EstadoLote.CON_PRIORIDAD:
      return { statusCode: 400, message: 'El estado Con Prioridad no se asigna desde el editor de lotes: se registra creando una prioridad.' };
    case EstadoLote.ALQUILADO:
      return { statusCode: 400, message: 'ALQUILADO ya no es un estado válido. Usa Ocupación en su lugar' };
    case EstadoLote.VENDIDO:
      return vigentes.ventaOcupa
        ? null
        : { statusCode: 409, message: 'No se puede marcar el lote como Vendido sin una venta registrada: registrá la venta desde Ventas.' };
    case EstadoLote.DISPONIBLE:
      if (vigentes.ventaOcupa) {
        return { statusCode: 409, message: 'El lote tiene una venta registrada: para liberarlo, cancelá la venta desde Ventas.' };
      }
      if (vigentes.reservaOcupa) {
        return { statusCode: 409, message: 'El lote tiene una reserva vigente: resolvela desde Reservas antes de cambiar el estado.' };
      }
      if (vigentes.prioridadActiva) {
        return { statusCode: 409, message: 'El lote tiene una prioridad activa: finalizala desde Prioridades antes de cambiar el estado.' };
      }
      if (actual === EstadoLote.EN_PROMOCION && vigentes.promocionActiva) {
        return { statusCode: 409, message: 'El lote tiene una promoción activa: quitala desde Promociones antes de cambiar el estado.' };
      }
      return null;
    default:
      return null;
  }
}
