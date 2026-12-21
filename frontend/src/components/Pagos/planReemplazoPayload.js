// Cuerpos de POST /ventas/:ventaId/pagos/plan/reemplazar y /plan/corregir-monto.
// planVigenteEsperadoId (#399): id del plan vigente que el operador estaba viendo al abrir el
// formulario. Si otra operación lo reemplazó mientras tanto, el backend responde 409 en lugar de
// reemplazar un plan distinto. No se envía montoTotalPlanificado: el servidor usa el saldo real.

/**
 * @param {object} data - valores del formulario (nombre, tipoFinanciacion, cantidadCuotas, fechaInicio, montoAnticipo, observaciones, descripcion)
 * @param {object[]} cuotas - cronograma ya normalizado para la API
 * @param {number} planVigenteEsperadoId - id del plan vigente mostrado al abrir el formulario
 * @param {(fecha: string) => string} aIso - convierte la fecha del input a ISO
 * @param {{ origen: "CORRECCION" | "REFINANCIACION", motivo: string }} trazabilidad - AI-063
 */
export function construirPayloadReemplazo(data, cuotas, planVigenteEsperadoId, aIso, trazabilidad) {
  const payload = {
    planVigenteEsperadoId: Number(planVigenteEsperadoId),
    origen: trazabilidad?.origen,
    motivo: String(trazabilidad?.motivo ?? "").trim(),
    nombre: String(data.nombre).trim(),
    tipoFinanciacion: data.tipoFinanciacion,
    cantidadCuotas: Number(data.cantidadCuotas),
    fechaInicio: aIso(data.fechaInicio),
    cuotas,
  };
  if (data.montoAnticipo !== undefined && data.montoAnticipo !== "") {
    payload.montoAnticipo = Number(data.montoAnticipo);
  }
  if (data.observaciones?.trim()) {
    payload.observaciones = data.observaciones.trim();
  }
  if (data.descripcion?.trim()) {
    payload.descripcion = data.descripcion.trim();
  }
  return payload;
}

/**
 * Corrección de monto (AI-063). `montoEsperado` y `planVigenteEsperadoId` son los que el operador
 * estaba viendo al abrir el formulario (se fijan al abrirlo); el servidor calcula el capital, salvo con
 * la seña en otra moneda (AI-080, opción C): ahí va el importe que indicó el operador.
 * @param {object} data - valores del formulario
 * @param {object[]} cuotas - cronograma ya normalizado para la API
 * @param {{ montoEsperado: number, planVigenteEsperadoId: number, montoNuevo: number|string, motivo: string, montoTotalPlanificado?: number }} correccion
 * @param {(fecha: string) => string} aIso
 */
export function construirPayloadCorreccionMonto(data, cuotas, correccion, aIso) {
  const { planVigenteEsperadoId, ...cuerpo } = construirPayloadReemplazo(
    data, cuotas, correccion.planVigenteEsperadoId, aIso, { motivo: correccion.motivo },
  );
  delete cuerpo.origen;
  return {
    montoEsperado: Number(correccion.montoEsperado),
    montoNuevo: Number(correccion.montoNuevo),
    planVigenteEsperadoId,
    ...cuerpo,
    ...(correccion.montoTotalPlanificado !== undefined ? { montoTotalPlanificado: Number(correccion.montoTotalPlanificado) } : {}),
  };
}
