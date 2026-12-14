// src/services/ventaLock.ts
// Punto de serialización de las operaciones financieras de una venta (#399).
//
// Registrar un pago, aplicar un recargo, crear el plan inicial y reemplazar el plan vigente bloquean
// primero la fila de la venta y recién después leen y escriben planes, cuotas y pagos. Así dos
// operaciones financieras sobre la misma venta se serializan y cada una decide sobre la situación
// vigente (plan, cuotas y pagos confirmados), releída con el lock tomado.
//
// Orden de bloqueos: lote → venta (protocolo comercial de D2, ver loteLock.ts) y venta → plan/cuotas/
// pagos. Ningún camino financiero bloquea el lote ni toma la venta después de una cuota, así que no se
// forma un ciclo con la cancelación (lote → venta) ni con otro cambio de estado de la venta.
//
// FOR NO KEY UPDATE: la misma fuerza que un UPDATE que no cambia claves. Serializa con los cambios de
// estado de la venta y entre operaciones financieras, sin bloquear los KEY SHARE que toman las FK al
// insertar en otras tablas (archivos, reservas consumidas) que referencian la venta.
import { EstadoOperativo, EstadoVenta, Moneda, Prisma } from '../generated/prisma';

// `moneda` (AI-067): la moneda pactada se decide con la venta bloqueada, igual que el monto.
export type VentaBloqueada = { estado: EstadoVenta; estadoOperativo: EstadoOperativo; monto: Prisma.Decimal; moneda: Moneda };

export async function bloquearVenta(tx: Prisma.TransactionClient, ventaId: number): Promise<VentaBloqueada | null> {
  const [venta] = await tx.$queryRaw<VentaBloqueada[]>`
    SELECT "estado", "estadoOperativo", "monto", "moneda" FROM "Venta" WHERE "id" = ${ventaId} FOR NO KEY UPDATE`;
  return venta ?? null;
}
