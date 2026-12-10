// Reglas de presentación de reservas compartidas por la tabla, el editor y las ofertas.
//
// R-02: una reserva consumida por una venta (tiene ventaId) conserva su estado histórico (p. ej.
// Aceptada) y su vínculo con la venta, aunque la venta se cancele. Es historial: no ocupa el lote,
// no admite cambios de estado ni ofertas (el backend los rechaza), así que no se ofrecen.

/** La reserva fue consumida por una venta. */
export const esReservaConsumida = (reserva) =>
  reserva?.consumida === true || (reserva?.ventaId !== undefined && reserva?.ventaId !== null);

/** Estados de reserva: value técnico + label Title Case. */
export const ESTADOS_RESERVA = [
  { value: "ACTIVA", label: "Activa" },
  { value: "CANCELADA", label: "Cancelada" },
  { value: "ACEPTADA", label: "Aceptada" },
  { value: "RECHAZADA", label: "Rechazada" },
  { value: "EXPIRADA", label: "Expirada" },
  { value: "CONTRAOFERTA", label: "Contraoferta" },
];

// Transiciones manuales permitidas desde cada estado (las demás, vía negociación).
const TRANSICIONES = {
  CANCELADA: ["CANCELADA", "ACTIVA"],
  ACEPTADA: ["ACEPTADA", "RECHAZADA", "CANCELADA"],
  ACTIVA: ["ACTIVA", "CANCELADA"],
  RECHAZADA: ["RECHAZADA", "ACTIVA"],
  CONTRAOFERTA: ["CONTRAOFERTA"],
  EXPIRADA: ["EXPIRADA", "ACTIVA"],
};

/**
 * Opciones del selector de estado del editor: el estado actual y sus transiciones manuales. Una
 * reserva consumida solo muestra su estado actual.
 */
export function estadosReservaDisponibles(estadoActual, { consumida = false } = {}) {
  const actual = String(estadoActual ?? "").toUpperCase();
  const permitidos = consumida ? [actual] : TRANSICIONES[actual] ?? [actual];
  return ESTADOS_RESERVA.filter((e) => permitidos.includes(e.value));
}
