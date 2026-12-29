// src/utils/causaRevision.js
// Textos de las causas por las que la financiación de una venta requiere revisión (RN-008). Los usan la
// pantalla de pagos y el reporte de cuotas vencidas. El Excel del reporte repite los mismos textos
// (Backend/src/services/reporte.excel.ts): si cambia uno, cambia el otro.

/** Causa de la revisión que informa el servidor (#315, AI-063). */
export const CAUSA_REVISION_TEXTO = {
  MULTIPLES_PLANES_VIGENTES:
    "hay más de un plan de pago marcado como vigente y no se puede determinar cuál rige la deuda",
  CADENA_FINANCIACION_INCOMPLETA:
    "falta una versión en su historial de planes de pago (no está la versión inicial o hay un salto entre versiones)",
  PLAN_INICIAL_NO_COINCIDE: "el plan inicial no coincide con el monto de la venta menos la seña de la reserva",
  CORRECCION_MONTO_INCONSISTENTE:
    "una corrección de monto registrada no coincide con sus planes o con el monto actual de la venta",
  REEMPLAZO_NO_CONSERVA_SALDO:
    "una versión del plan no coincide con el saldo que quedaba en la versión anterior (cuotas y recargos menos pagos)",
  CUOTAS_NO_COINCIDEN_CON_PLAN: "las cuotas de una versión del plan no suman el importe de ese plan (sin contar recargos)",
  MONEDA_PLANES_DISTINTAS: "las versiones del plan de pago no están todas en la misma moneda",
};

const CAUSA_DESCONOCIDA_TEXTO = "la financiación requiere revisión";

/**
 * Motivo legible de la revisión. Una causa que esta versión no conoce da un texto genérico, nunca el código.
 *
 * @param {string} causa - CausaRevisionFinanciacion
 * @returns {string}
 */
export function textoCausaRevision(causa) {
  return Object.hasOwn(CAUSA_REVISION_TEXTO, causa) ? CAUSA_REVISION_TEXTO[causa] : CAUSA_DESCONOCIDA_TEXTO;
}
