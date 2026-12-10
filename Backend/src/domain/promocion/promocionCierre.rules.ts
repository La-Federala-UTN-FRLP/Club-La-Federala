// domain/promocion/promocionCierre.rules.ts
// Reglas puras del ciclo de cierre de una promoción (#393, RN-005 / R-03).
//
// Cerrar una promoción (expiración, finalización manual o consumo por una venta) es siempre
// definitivo: la promoción queda inactiva como historial. Sobre el lote solo se deshace lo que la
// promoción cambió y que sigue como ella lo dejó:
// - estado: vuelve a `estadoAnterior` solo si el lote sigue EN_PROMOCION. Si está reservado, con
//   prioridad, vendido o no disponible, conserva su estado (la operación posterior no se pisa);
// - precio: vuelve a `precioAnterior` (precio de lista) solo si el lote conserva el precio
//   promocional, en cualquier estado. Un precio editado después por un administrador no se pisa.
// Ningún cierre modifica montos registrados (venta, seña, ofertas, planes, cuotas): no dependen del
// precio del lote.

import { EstadoLote, Prisma } from '../../generated/prisma';

export type LoteDataCierrePromocion = { estado?: EstadoLote; precio?: Prisma.Decimal };

export function decidirCierrePromocion(
  lote: { estado: EstadoLote; precio: Prisma.Decimal | null },
  promocion: { estadoAnterior: EstadoLote; precioAnterior: Prisma.Decimal; precioPromocional: Prisma.Decimal },
): LoteDataCierrePromocion {
  const loteData: LoteDataCierrePromocion = {};
  if (lote.estado === EstadoLote.EN_PROMOCION) {
    loteData.estado = promocion.estadoAnterior;
  }
  if (lote.precio !== null && new Prisma.Decimal(lote.precio).equals(promocion.precioPromocional)) {
    loteData.precio = promocion.precioAnterior;
  }
  return loteData;
}

/**
 * Vigencia de una promoción activa en un instante: misma semántica que el job de expiración, que
 * cierra las de `fin <= now`. Sin fin, es vigente hasta que se cierre.
 */
export function promocionVigente(promocion: { activa: boolean; fin: Date | null }, now: Date): boolean {
  return promocion.activa && (promocion.fin === null || promocion.fin.getTime() > now.getTime());
}

/**
 * Estado del lote al terminar una reserva o una prioridad (R-03.1, R-03.2): EN_PROMOCION solo si
 * existe una promoción activa y vigente; si no, DISPONIBLE. No usa el estado que tenía el lote al
 * crearse la operación: una promoción vencida o quitada mientras tanto no se restaura.
 */
export function estadoLoteAlLiberar(hayPromocionVigente: boolean): EstadoLote {
  return hayPromocionVigente ? EstadoLote.EN_PROMOCION : EstadoLote.DISPONIBLE;
}
