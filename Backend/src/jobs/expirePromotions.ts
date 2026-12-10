// src/jobs/expirePromotions.ts
// Job para expirar promociones automáticamente
import { expirePromocionesVencidas } from '../services/promocion.service';

/**
 * Expira promociones vencidas (#393, R-03.5).
 * Delega en expirePromocionesVencidas, que usa el mismo cierre que quitar una promoción: la cierra
 * definitivamente en una transacción con el lote bloqueado. Si el lote sigue EN_PROMOCION vuelve a
 * su estado anterior; si está reservado, con prioridad, vendido o no disponible conserva su estado.
 * El precio de lista se restaura solo si el lote conserva el precio promocional.
 *
 * @returns {Promise<number>} Cantidad de promociones expiradas
 */
export async function expirePromotions(): Promise<number> {
  const now = new Date();
  console.log(`[expirePromotions] Iniciando expiración de promociones - ${now.toISOString()}`);

  const { expired } = await expirePromocionesVencidas(now);

  console.log(`[expirePromotions] Promociones expiradas: ${expired}`);
  return expired;
}
