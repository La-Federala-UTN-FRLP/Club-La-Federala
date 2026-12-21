// src/components/FilterBar/utils/reservasChips.js
// Contrato compatible con FilterBarBase y Ventas
import { fmtMonto } from "../../../utils/pagoUtils";
import { monedaDelRango } from "./ventasChips";

/**
 * AI-080: moneda sobre la que se aplica el rango de seña: la elegida o, sin elegir, USD (mismo criterio
 * que el monto de Ventas, AI-067). El chip y la escala del rango la muestran: nunca se compara entre monedas.
 */
export const monedaDelRangoSena = (monedaSena) => monedaDelRango(monedaSena ? [monedaSena] : []);

const getLabel = (x) => {
  if (x == null) return "";
  if (typeof x === "string") return x;
  if (typeof x === "number") return String(x);
  if (typeof x === "object") return x.label ?? x.name ?? x.value ?? "";
  return String(x);
};

export const nice = (s) =>
  getLabel(s)
    .replace(/_/g, " ")
    .toLowerCase()
    .replace(/\b\w/g, (c) => c.toUpperCase());

export function reservasChipsFrom(applied, catalogs) {
  const chips = [];

  if (applied.q) {
    chips.push({ k: "q", label: `Buscar: ${applied.q}` });
  }

  // Visibilidad (estadoOperativo) - solo mostrar si no es el default "OPERATIVO"
  const visibilidad = applied.visibilidad ?? applied.estadoOperativo ?? "OPERATIVO";
  if (visibilidad !== "OPERATIVO") {
    const visibilidadLabel = visibilidad === "ELIMINADO" ? "Eliminadas" : visibilidad;
    chips.push({ k: "visibilidad", v: visibilidad, label: `${visibilidadLabel}` });
  }

  // Estado (plural, como el field.id) - estado de negocio
  (applied.estado || []).forEach((v) => {
    chips.push({ k: "estado", v, label: `Estado: ${nice(v)}` });
  });

  // Inmobiliarias (plural, como el field.id)
  // Buscar el nombre en el catálogo si solo viene el ID
  const inmCatalog = catalogs?.inmobiliarias || [];
  (applied.inmobiliarias || []).forEach((v) => {
    let label = getLabel(v);
    // Si el valor es un ID (número o string numérico), buscar el nombre en el catálogo
    if (typeof v === 'number' || (typeof v === 'string' && /^\d+$/.test(v))) {
      const found = inmCatalog.find(opt => String(opt.value) === String(v));
      if (found) label = found.label;
    }
    chips.push({ k: "inmobiliarias", v, label: `Inmobiliaria: ${label}` });
  });

  // Fecha de Reserva
  if (applied.fechaReserva && (applied.fechaReserva.min !== null || applied.fechaReserva.max !== null)) {
    const { min, max } = applied.fechaReserva;
    const minStr = min !== null ? new Date(min).toLocaleDateString("es-AR") : "∞";
    const maxStr = max !== null ? new Date(max).toLocaleDateString("es-AR") : "∞";
    chips.push({ k: "fechaReserva", v: { min, max }, label: `Fecha Reserva: ${minStr} - ${maxStr}` });
  }

  // Fecha de Creación
  if (applied.fechaFinReserva && (applied.fechaFinReserva.min !== null || applied.fechaFinReserva.max !== null)) {
    const { min, max } = applied.fechaFinReserva;
    const minStr = min !== null ? new Date(min).toLocaleDateString("es-AR") : "∞";
    const maxStr = max !== null ? new Date(max).toLocaleDateString("es-AR") : "∞";
    chips.push({ k: "fechaFinReserva", v: { min, max }, label: `Plazo Reserva: ${minStr} - ${maxStr}` });
  }

  // Días restantes
  if (applied.diasRestantes !== null && applied.diasRestantes !== undefined && applied.diasRestantes !== '') {
    chips.push({ k: "diasRestantes", v: applied.diasRestantes, label: `Días Restantes: ≤ ${applied.diasRestantes}` });
  }

  // Moneda de la seña (AI-080)
  if (applied.monedaSena) {
    chips.push({ k: "monedaSena", v: applied.monedaSena, label: `Moneda de la seña: ${getLabel(applied.monedaSena)}` });
  }

  // Seña: el rango en la moneda sobre la que se aplica (AI-080)
  if (applied.seña && (applied.seña.min != null || applied.seña.max != null)) {
    const { min, max } = applied.seña;
    const moneda = monedaDelRangoSena(applied.monedaSena);
    let rango;
    if (min != null && max != null) rango = `${fmtMonto(min, moneda)} - ${fmtMonto(max, moneda)}`;
    else if (min != null) rango = `≥ ${fmtMonto(min, moneda)}`;
    else rango = `≤ ${fmtMonto(max, moneda)}`;
    chips.push({ k: "seña", v: { min, max }, label: `Seña: ${rango} (${moneda})` });
  }

  return chips;
}
