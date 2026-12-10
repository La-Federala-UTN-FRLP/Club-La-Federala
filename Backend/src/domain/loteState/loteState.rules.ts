// domain/loteState/loteState.rules.ts
// Funciones puras que calculan decisiones de estado (reglas de negocio)

import prisma from '../../config/prisma';
import { EstadoLote, EstadoPrioridad, EstadoReserva } from '../../generated/prisma';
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
