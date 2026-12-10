// src/services/loteLock.ts
// Punto de serialización de las transiciones comerciales de un lote (#393, #394, #395).
//
// Orden de bloqueos: toda transacción que cambia el estado comercial de una reserva, una venta, una
// prioridad o una promoción bloquea primero la fila del lote y recién después las de esas
// entidades. Así dos operaciones sobre el mismo lote se serializan en el lote y no pueden esperarse
// en orden cruzado (lote → reserva contra reserva → lote). Los identificadores que se leen antes de
// bloquear (reserva.loteId, venta.loteId, prioridad.loteId) no cambian después de crearse.
//
// FOR NO KEY UPDATE es la misma fuerza que toma un UPDATE que no cambia claves: serializa con las
// escrituras del lote sin chocar con los KEY SHARE que toman las FK al insertar en otras tablas.
import { EstadoLote, Prisma } from '../generated/prisma';

export type LoteBloqueado = { estado: EstadoLote; precio: Prisma.Decimal | null };

export async function bloquearLote(tx: Prisma.TransactionClient, loteId: number): Promise<LoteBloqueado | null> {
  const [lote] = await tx.$queryRaw<LoteBloqueado[]>`
    SELECT "estado", "precio" FROM "Lote" WHERE "id" = ${loteId} FOR NO KEY UPDATE`;
  return lote ?? null;
}
