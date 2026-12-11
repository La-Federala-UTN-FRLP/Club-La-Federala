// Cuerpo de POST /ventas/:ventaId/pagos/plan/reemplazar.
// planVigenteEsperadoId (#399): id del plan vigente que el operador estaba viendo al abrir el
// formulario. Si otra operación lo reemplazó mientras tanto, el backend responde 409 en lugar de
// reemplazar un plan distinto. No se envía montoTotalPlanificado: el servidor usa el saldo real.

/**
 * @param {object} data - valores del formulario (nombre, tipoFinanciacion, cantidadCuotas, fechaInicio, montoAnticipo, observaciones, descripcion)
 * @param {object[]} cuotas - cronograma ya normalizado para la API
 * @param {number} planVigenteEsperadoId - id del plan vigente mostrado al abrir el formulario
 * @param {(fecha: string) => string} aIso - convierte la fecha del input a ISO
 */
export function construirPayloadReemplazo(data, cuotas, planVigenteEsperadoId, aIso) {
  const payload = {
    planVigenteEsperadoId: Number(planVigenteEsperadoId),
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
