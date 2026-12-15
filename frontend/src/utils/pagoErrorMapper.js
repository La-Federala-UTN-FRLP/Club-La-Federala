/**
 * Mapea errores del backend (Zod / dominio) del submódulo Pagos a errores por campo.
 * Soporta paths anidados como cuotas.0.numeroCuota para mostrar errores en filas del cronograma.
 */
export function mapPagoBackendError(error, options = {}) {
  const { defaultMessage = "Error al crear el plan de pago" } = options;
  const fieldErrors = {};

  const errorMsg =
    error?.message ||
    error?.response?.message ||
    defaultMessage;

  // Errores estructurados de Zod (array con field + message)
  const errors = error?.response?.errors;
  if (errors && Array.isArray(errors)) {
    errors.forEach((err) => {
      const field = err.field ?? err.path?.[0] ?? "";
      const mensaje = err.message || "";
      if (field) {
        fieldErrors[field] = mensaje || fieldErrors[field] || "Error de validación";
      }
    });

    const generalMessage =
      errorMsg && Object.keys(fieldErrors).length === 0 ? errorMsg : null;
    return { fieldErrors, generalMessage };
  }

  // Errores 403/409 u otros: mensaje general sin campo
  return { fieldErrors, generalMessage: errorMsg };
}

const HINT_ACTUALIZAR = " Cerrá este formulario o actualizá la página y volvé a intentar.";

// AI-063 (M3): con la base de la financiación en revisión el servidor rechaza pagos, recargos,
// reemplazos y correcciones de monto sin escribir nada. Mensaje del backend actual y de los anteriores
// (revisión de #434: incluye cadenas incompletas y más de un plan vigente).
const MENSAJES_BACKEND_REVISION = [
  "La financiación de esta venta requiere revisión: su historial de planes de pago no permite determinar con seguridad la deuda (los planes no coinciden con el monto de la venta menos la seña, con las correcciones de monto registradas o con el saldo refinanciado de la versión anterior, las cuotas de un plan no suman su importe, falta una versión o hay más de un plan vigente). No se hicieron cambios.",
  "La financiación de esta venta requiere revisión: su historial de planes de pago no permite determinar con seguridad la deuda (los planes no coinciden con el monto de la venta menos la seña, con las correcciones de monto registradas o con el saldo refinanciado de la versión anterior, falta una versión o hay más de un plan vigente). No se hicieron cambios.",
  "La financiación de esta venta requiere revisión: sus planes de pago no coinciden con el monto de la venta menos la seña de la reserva, con sus correcciones de monto registradas o con el saldo refinanciado de la versión anterior, así que no se puede determinar con seguridad la deuda. No se hicieron cambios.",
  "La financiación de esta venta requiere revisión: el plan de pagos no coincide con el monto de la venta menos la seña de la reserva ni con sus correcciones de monto registradas, así que no se puede determinar con seguridad la deuda. No se hicieron cambios.",
  "La financiación de esta venta requiere revisión: el plan inicial no coincide con el monto de la venta menos la seña de la reserva, así que no se puede determinar con seguridad el saldo a refinanciar. No se hicieron cambios.",
];

export const MENSAJE_FINANCIACION_REVISION_UI =
  "La financiación de esta venta requiere revisión: su historial de planes de pago no permite determinar la deuda. " +
  "Hasta conciliarla no se pueden registrar pagos ni recargos, corregir el monto ni reemplazar el plan. No se hicieron cambios.";

const esRevision = (msg) => MENSAJES_BACKEND_REVISION.includes(msg);

/** Mensajes 409 del servicio de registro de pago → texto claro para el usuario */
function mapRegistrarPagoConflictMessage(raw) {
  const msg = String(raw || "").trim();
  if (esRevision(msg)) return MENSAJE_FINANCIACION_REVISION_UI;
  const table = {
    "La venta está eliminada": "La venta no está disponible para registrar pagos.",
    "La venta no tiene un plan de pago vigente": "No hay plan de pago vigente. Verificá la venta o actualizá la página.",
    "Cuota no encontrada": "No se encontró la cuota indicada." + HINT_ACTUALIZAR,
    "La cuota indicada no pertenece al plan vigente de la venta":
      "Esa cuota no corresponde al plan vigente." + HINT_ACTUALIZAR,
    "La cuota ya está paga o no tiene saldo pendiente":
      "Esta cuota ya no tiene saldo pendiente (puede estar paga)." + HINT_ACTUALIZAR,
    "No hay cuotas pendientes de pago": "No quedan cuotas pendientes de cobro.",
    "Solo puede registrarse pago sobre la primera cuota con saldo pendiente":
      "Solo se puede cobrar la próxima cuota en orden. Los datos pueden haber cambiado." + HINT_ACTUALIZAR,
    "El monto del pago supera el saldo pendiente de la cuota":
      "El monto supera el saldo pendiente de la cuota (puede haberse actualizado)." + HINT_ACTUALIZAR,
    "El plan de pagos fue reemplazado mientras se registraba el pago. El pago no se registró: actualizá la página y revisá el plan vigente.":
      "Otra operación reemplazó el plan de pagos mientras registrabas el pago. El pago no se registró." +
      HINT_ACTUALIZAR,
  };
  if (table[msg]) return table[msg];
  if (msg.toLowerCase().includes("supera el saldo")) {
    return table["El monto del pago supera el saldo pendiente de la cuota"];
  }
  if (msg.toLowerCase().includes("primera cuota")) {
    return table["Solo puede registrarse pago sobre la primera cuota con saldo pendiente"];
  }
  return msg + (msg.endsWith(".") ? "" : ".") + HINT_ACTUALIZAR;
}

/**
 * Errores al registrar un pago: campos Zod + conflictos 409 con mensajes accionables.
 * @param {Error & { statusCode?: number; response?: object }} error
 * @returns {{ fieldErrors: Record<string, string>, generalMessage: string | null }}
 */
export function mapRegistrarPagoError(error) {
  const base = mapPagoBackendError(error, { defaultMessage: "Error al registrar el pago" });
  if (Object.keys(base.fieldErrors).length > 0) {
    return base;
  }

  const status = error?.statusCode;
  const rawMsg = error?.message || error?.response?.message || "";

  if (status === 409 && rawMsg) {
    return { fieldErrors: {}, generalMessage: mapRegistrarPagoConflictMessage(rawMsg) };
  }

  return base;
}

/** Mensajes 409 del servicio de recargo manual */
function mapAplicarRecargoConflictMessage(raw) {
  const msg = String(raw || "").trim();
  if (esRevision(msg)) return MENSAJE_FINANCIACION_REVISION_UI;
  const table = {
    "La venta está eliminada": "La venta no está disponible para aplicar recargos.",
    "La venta no tiene un plan de pago vigente": "No hay plan de pago vigente. Verificá la venta o actualizá la página.",
    "Cuota no encontrada": "No se encontró la cuota indicada." + HINT_ACTUALIZAR,
    "La cuota indicada no pertenece al plan vigente de la venta":
      "Esa cuota no corresponde al plan vigente." + HINT_ACTUALIZAR,
    "La cuota ya está paga o no tiene saldo pendiente":
      "Esta cuota ya no tiene saldo pendiente (puede estar paga)." + HINT_ACTUALIZAR,
    "Solo se puede aplicar recargo a una cuota vencida con saldo pendiente":
      "Solo se puede aplicar recargo a una cuota vencida con saldo pendiente. Verificá fechas y saldo." +
      HINT_ACTUALIZAR,
    "El plan de pagos fue reemplazado mientras se aplicaba el recargo. El recargo no se aplicó: actualizá la página y revisá el plan vigente.":
      "Otra operación reemplazó el plan de pagos mientras aplicabas el recargo. El recargo no se aplicó." +
      HINT_ACTUALIZAR,
  };
  if (table[msg]) return table[msg];
  if (msg.toLowerCase().includes("vencida")) {
    return table["Solo se puede aplicar recargo a una cuota vencida con saldo pendiente"];
  }
  return msg + (msg.endsWith(".") ? "" : ".") + HINT_ACTUALIZAR;
}

/**
 * Errores al aplicar recargo: Zod + 409.
 * @param {Error & { statusCode?: number; response?: object }} error
 */
export function mapAplicarRecargoError(error) {
  const base = mapPagoBackendError(error, { defaultMessage: "Error al aplicar el recargo" });
  if (Object.keys(base.fieldErrors).length > 0) {
    return base;
  }

  const status = error?.statusCode;
  const rawMsg = error?.message || error?.response?.message || "";

  if (status === 409 && rawMsg) {
    return { fieldErrors: {}, generalMessage: mapAplicarRecargoConflictMessage(rawMsg) };
  }

  return base;
}

const HINT_REEMPLAZO = " Cerrá el formulario o actualizá la página y volvé a intentar.";

/** Mensajes 409 / dominio al reemplazar plan → texto claro */
function mapReemplazarPlanConflictMessage(raw) {
  const msg = String(raw || "").trim();
  if (esRevision(msg)) return MENSAJE_FINANCIACION_REVISION_UI;
  const table = {
    "La venta está eliminada": "La venta no está disponible para reemplazar el plan.",
    "La venta no tiene un plan vigente para reemplazar":
      "No hay plan vigente para reemplazar. Verificá la venta o actualizá la página.",
    // #400 / R-14: el backend actual corrige un plan sin pagos con una nueva versión. Este texto solo
    // lo devuelve una versión anterior del backend; no se promete la edición que esa versión anunciaba.
    "El reemplazo de plan solo aplica cuando ya existen pagos registrados sobre el plan vigente; hasta entonces puede editarse el plan directamente":
      "Esta versión del servidor todavía no permite corregir un plan sin pagos registrados. No se hicieron cambios.",
    // AI-063: con pagos registrados la versión nueva solo puede ser una refinanciación.
    'La venta tiene pagos registrados: la nueva versión del plan es una refinanciación del saldo, no una corrección. Elegí "Refinanciación" e indicá el motivo. No se hicieron cambios.':
      'La venta ya tiene pagos registrados: la nueva versión es una refinanciación. Elegí "Refinanciación" e indicá el motivo. No se hicieron cambios.',
    "No se permite cambiar la moneda al reemplazar el plan":
      "No se puede cambiar la moneda al reemplazar el plan. La moneda debe ser la del plan actual.",
    "El plan no puede reemplazarse porque no existe saldo pendiente":
      "No hay saldo pendiente para redistribuir; no corresponde reemplazar el plan.",
    "No se pueden crear ni reemplazar planes de pago sobre una venta cancelada":
      "La venta está cancelada: no se puede reemplazar su plan de pagos. No se hicieron cambios.",
    // El backend recalcula el saldo real bajo lock; si no coincide con la suma enviada puede ser un
    // error de carga o que otro operador registró un pago/recargo con el formulario abierto (#399).
    "El nuevo cronograma debe coincidir con el saldo pendiente real":
      "La suma del nuevo cronograma no coincide con el saldo pendiente actual del plan. No se hicieron cambios. " +
      "Revisá los montos de las cuotas; si se registró un pago o un recargo mientras tenías el formulario abierto, " +
      "cerrá el formulario para ver el saldo actualizado.",
    "El plan de pagos ya no es el que se estaba reemplazando: otra operación lo modificó. Actualizá la página y revisá el plan vigente antes de volver a intentarlo.":
      "Otra operación reemplazó el plan que estabas viendo. No se hicieron cambios." + HINT_REEMPLAZO,
    "El saldo pendiente del plan cambió mientras se preparaba el reemplazo (se registró un pago o un recargo). Actualizá la página y revisá el saldo antes de volver a intentarlo.":
      "Se registró un pago o un recargo mientras preparabas el reemplazo y el saldo pendiente cambió. No se hicieron cambios." +
      HINT_REEMPLAZO,
  };
  if (table[msg]) return table[msg];
  if (msg.toLowerCase().includes("saldo pendiente real") || msg.toLowerCase().includes("monto esperado")) {
    return table["El nuevo cronograma debe coincidir con el saldo pendiente real"];
  }
  if (msg.toLowerCase().includes("moneda")) {
    return table["No se permite cambiar la moneda al reemplazar el plan"];
  }
  return msg + (msg.endsWith(".") ? "" : ".") + HINT_REEMPLAZO;
}

/**
 * Errores al reemplazar plan: Zod (400) + conflictos 409.
 * @param {Error & { statusCode?: number; response?: object }} error
 */
export function mapReemplazarPlanPagoError(error) {
  const base = mapPagoBackendError(error, { defaultMessage: "Error al reemplazar el plan de pago" });
  if (Object.keys(base.fieldErrors).length > 0) {
    return base;
  }

  const status = error?.statusCode;
  const rawMsg = error?.message || error?.response?.message || "";

  if (status === 409 && rawMsg) {
    return { fieldErrors: {}, generalMessage: mapReemplazarPlanConflictMessage(rawMsg) };
  }

  return base;
}

/** Mensajes de la corrección de monto (AI-063) → texto para el operador. Sin reintentos automáticos. */
function mapCorregirMontoConflictMessage(raw) {
  const msg = String(raw || "").trim();
  if (esRevision(msg)) return MENSAJE_FINANCIACION_REVISION_UI;
  const table = {
    "La venta está eliminada": "La venta no está disponible para corregir su monto.",
    "El monto de la venta o su plan vigente cambiaron mientras se preparaba la corrección. Actualizá la página y revisá los datos antes de volver a intentarlo. No se hicieron cambios.":
      "Otra operación cambió el monto de la venta o su plan vigente mientras preparabas la corrección. No se hicieron cambios." +
      HINT_REEMPLAZO,
  };
  if (table[msg]) return table[msg];
  if (msg.toLowerCase().includes("no coincide con el monto esperado") || msg.toLowerCase().includes("suma de las cuotas")) {
    return "La suma del cronograma no coincide con el capital corregido (monto nuevo − seña). Revisá las cuotas. No se hicieron cambios.";
  }
  // El resto de los rechazos del servidor (estado, pagos, recargos, documentos, sin plan) ya explican
  // la causa y que no hubo cambios: se muestran tal cual.
  return msg + (msg.endsWith(".") ? "" : ".");
}

/**
 * Errores de la corrección de monto: Zod (400, por campo) + reglas del servidor (400/409).
 * @param {Error & { statusCode?: number; response?: object }} error
 */
export function mapCorregirMontoError(error) {
  const base = mapPagoBackendError(error, { defaultMessage: "Error al corregir el monto de la venta" });
  if (Object.keys(base.fieldErrors).length > 0) return base;
  const rawMsg = error?.message || error?.response?.message || "";
  if ((error?.statusCode === 409 || error?.statusCode === 400) && rawMsg) {
    return { fieldErrors: {}, generalMessage: mapCorregirMontoConflictMessage(rawMsg) };
  }
  return base;
}
