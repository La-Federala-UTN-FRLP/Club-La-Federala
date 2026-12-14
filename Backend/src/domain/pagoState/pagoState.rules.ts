// domain/pagoState/pagoState.rules.ts
// Reglas puras para cálculos y estados del submódulo Pagos (sin acceso a DB, sin Prisma Client)

import { EstadoCuota, EstadoCobro } from '../../generated/prisma';
import type { CuotaParaEvaluacion } from './pagoState.types';

/**
 * Aritmética de importes (#401, AI-064). Los importes se persisten en Decimal(12,2) y llegan acá como
 * `number` con hasta dos decimales (la API rechaza más). Sumar y restar esos `number` directamente
 * arrastra el error de representación: 33.333,33 − (0,02 + 33.333,31) da 7e-12, no 0, y una cuota
 * completamente pagada quedaba en PAGO_PARCIAL. Estas operaciones trabajan en centavos enteros (exactos
 * hasta 2^53, muy por encima de Decimal(12,2)) y devuelven el `number` del importe exacto.
 */
const aCentavos = (monto: number): number => Math.round(monto * 100);

/** Σ de importes de dos decimales, exacta. */
export function sumarImportes(...montos: number[]): number {
  return montos.reduce((acc, m) => acc + aCentavos(m), 0) / 100;
}

/**
 * Igualdad monetaria exacta (#401, AI-064): dos importes coinciden si tienen los mismos centavos. No hay
 * tolerancia: una diferencia de 0,01 es una diferencia económica. Solo absorbe el error de representación
 * de `number` (0,1 + 0,2 frente a 0,3).
 */
export function igualesImportes(a: number, b: number): boolean {
  return aCentavos(a) === aCentavos(b);
}

/**
 * Importe que deben sumar las cuotas (capital, sin recargos) de un plan según su tipo de financiación.
 * Regla única del alta, el reemplazo, la corrección de monto y la coherencia de la base (M3).
 */
export function montoEsperadoCuotas(tipoFinanciacion: string, montoTotalPlanificado: number, montoAnticipo: number): number {
  switch (tipoFinanciacion) {
    case 'CUOTAS_FIJAS':
    case 'PERSONALIZADO':
      return calcularMontoFinanciado(montoTotalPlanificado, montoAnticipo);
    default: // CONTADO (sin anticipo) y ANTICIPO_CUOTAS (la cuota anticipo es parte del cronograma)
      return montoTotalPlanificado;
  }
}

/**
 * montoFinanciado = montoTotalPlanificado - montoAnticipo
 */
export function calcularMontoFinanciado(
  montoTotalPlanificado: number,
  montoAnticipo: number
): number {
  return (aCentavos(montoTotalPlanificado) - aCentavos(montoAnticipo)) / 100;
}

/**
 * montoTotalExigible = montoOriginal + montoRecargoManual
 */
export function calcularMontoTotalExigible(
  montoOriginal: number,
  montoRecargoManual: number
): number {
  return sumarImportes(montoOriginal, montoRecargoManual);
}

/**
 * saldoPendiente = montoTotalExigible - montoPagado
 * No devuelve negativo; si hay datos inconsistentes, devuelve 0.
 */
export function calcularSaldoPendiente(
  montoTotalExigible: number,
  montoPagado: number
): number {
  const saldo = (aCentavos(montoTotalExigible) - aCentavos(montoPagado)) / 100;
  return saldo <= 0 ? 0 : saldo;
}

/**
 * Determina el estado persistido de una cuota.
 * PENDIENTE si montoPagado <= 0
 * PAGA si saldoPendiente <= 0
 * PAGO_PARCIAL si montoPagado > 0 y saldoPendiente > 0
 * No devuelve VENCIDA.
 */
export function determinarEstadoCuota(
  montoPagado: number,
  saldoPendiente: number
): EstadoCuota {
  if (montoPagado <= 0) return EstadoCuota.PENDIENTE;
  if (saldoPendiente <= 0) return EstadoCuota.PAGA;
  return EstadoCuota.PAGO_PARCIAL;
}

function inicioDiaLocal(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

/**
 * Vencida si saldoPendiente > 0 y el día de vencimiento es anterior al día de referencia
 * (comparación a nivel día civil, alineada al dominio: fechaVencimiento < hoy).
 * @param fechaReferencia - Si no se pasa, usa new Date() (útil para testear con fechas fijas)
 */
export function estaCuotaVencida(
  fechaVencimiento: Date,
  saldoPendiente: number,
  fechaReferencia: Date = new Date()
): boolean {
  if (saldoPendiente <= 0) return false;
  const v = inicioDiaLocal(fechaVencimiento);
  const r = inicioDiaLocal(fechaReferencia);
  return v.getTime() < r.getTime();
}

/**
 * Determina el estado de cobro de una venta.
 * PAGO_COMPLETO si saldoPendienteTotal <= 0
 * PENDIENTE si totalPagado <= 0
 * EN_CURSO en cualquier otro caso
 */
export function determinarEstadoCobro(
  totalPagado: number,
  saldoPendienteTotal: number
): EstadoCobro {
  if (saldoPendienteTotal <= 0) return EstadoCobro.PAGO_COMPLETO;
  if (totalPagado <= 0) return EstadoCobro.PENDIENTE;
  return EstadoCobro.EN_CURSO;
}

/**
 * Devuelve la primera cuota con saldoPendiente > 0, ordenada por numeroCuota ASC.
 * Si no hay cuotas pendientes, devuelve null.
 * No muta el array original.
 */
export function obtenerPrimeraCuotaPendiente(
  cuotas: CuotaParaEvaluacion[]
): CuotaParaEvaluacion | null {
  const ordenadas = [...cuotas].sort((a, b) => a.numeroCuota - b.numeroCuota);
  return ordenadas.find((c) => c.saldoPendiente > 0) ?? null;
}
