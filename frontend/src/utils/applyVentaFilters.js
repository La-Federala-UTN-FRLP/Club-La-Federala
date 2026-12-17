// src/utils/applyVentaFilters.js
// Filtra ventas en memoria, tolerante a distintas formas/formatos de datos.
import { monedaDeVenta } from "./ventaState.js";

const norm = (v) =>
  (v ?? "")
    .toString()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[_\s]+/g, " ")
    .trim();

const toNumber = (v) => {
  if (v == null) return null;
  // admite "50.000", "50,000", "$ 50.000", etc.
  const n = Number(String(v).replace(/[^\d.-]/g, ""));
  return Number.isFinite(n) ? n : null;
};

const toTime = (v) => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  const t = d.getTime();
  return Number.isFinite(t) ? t : null;
};

export function applyVentaFilters(rows = [], f = {}) {
  const {
    // Nota: 'texto' ya no se usa aquí, se maneja con applySearch en el componente
    // arrays (pueden venir como strings, números o incluso objetos con { id })
    tipoPago = [],
    inmobiliarias = [],

    // rangos
    fechaVentaMin = null,
    fechaVentaMax = null,
    plazoEscrituraMin = null, // Etapa 3
    plazoEscrituraMax = null, // Etapa 3
    montoMin = null,
    montoMax = null,
    // AI-067: moneda pactada (["USD"], ["ARS"] o ambas). El rango de monto se aplica sobre una sola
    // moneda: la elegida o USD; las ventas en otra moneda no entran en el rango (no se convierten).
    monedas = [],

    // estado puede venir ["Iniciada", "CON_BOLETO", ...]
    estados = [],
    
    // estadoOperativo (visibilidad)
    estadoOperativo = null,
    visibilidad = null,
  } = f;
  
  // Visibilidad (estadoOperativo) - se filtra en backend, pero por si acaso aplicamos también en frontend
  const visibilidadFilter = estadoOperativo ?? visibilidad ?? "OPERATIVO";

  // Normalizaciones base (ya no normalizamos texto aquí)
  const estadosSet =
    estados && estados.length
      ? new Set(estados.map((e) => norm(e)))
      : null;

  // Aceptar ids de inmobiliaria como [1, "2", { id: 3 }]
  const inmoIdsSet =
    inmobiliarias && inmobiliarias.length
      ? new Set(
          inmobiliarias.map((x) => {
            if (x && typeof x === "object") return String(x.id ?? x.value ?? "");
            return String(x ?? "");
          })
        )
      : null;

  // Rango de fechas (milisegundos)
  const tMin = toTime(fechaVentaMin);
  const tMax = toTime(fechaVentaMax);

  // Rango de plazo escritura (milisegundos) - Etapa 3
  const tPlazoMin = toTime(plazoEscrituraMin);
  const tPlazoMax = toTime(plazoEscrituraMax);

  // Rango de montos (números)
  const nMin = toNumber(montoMin);
  const nMax = toNumber(montoMax);
  const monedasSet = Array.isArray(monedas) && monedas.length ? new Set(monedas.map(String)) : null;
  const monedaRango = monedasSet && monedasSet.size === 1 ? [...monedasSet][0] : "USD";

  return rows.filter((v) => {
    // ----- Campos base normalizados -----
    const estadoNorm = norm(v.estado);
    const tipoPagoNorm = norm(v.tipoPago);

    // Inmobiliaria: id y nombre
    const inmoId = v?.inmobiliaria?.id ?? v?.inmobiliariaId ?? v?.inmobiliaria_id ?? null;
    const inmoIdStr = inmoId != null ? String(inmoId) : "";
    const inmoNombreNorm = norm(v?.inmobiliaria?.nombre);

    // Monto y Fecha
    const montoNum = toNumber(v.monto);
    const fechaMs = toTime(v.fechaVenta);
    const plazoEscrituraMs = toTime(v.plazoEscritura); // Etapa 3

    // ----- 0) Visibilidad (estadoOperativo) - se filtra en backend, pero por si acaso aplicamos también en frontend
    if (visibilidadFilter) {
      const estadoOp = String(v?.estadoOperativo ?? "OPERATIVO").toUpperCase();
      if (estadoOp !== visibilidadFilter.toUpperCase()) return false;
    }

    // ----- 1) Estados (estado de negocio, NO estadoOperativo) -----
    if (estadosSet && estadosSet.size > 0) {
      if (!estadosSet.has(estadoNorm)) return false;
    }

    // ----- 2) Tipo de Pago (si llega como lista) -----
    if (Array.isArray(tipoPago) && tipoPago.length > 0) {
      const tiposSet = new Set(tipoPago.map((t) => norm(t)));
      if (!tiposSet.has(tipoPagoNorm)) return false;
    }

    // ----- 3) Inmobiliarias -----
    if (inmoIdsSet && inmoIdsSet.size > 0) {
      // match por id (preferente) o por nombre: con que coincida una alcanza
      const matchById = inmoIdStr && inmoIdsSet.has(inmoIdStr);
      const matchByName =
        inmoNombreNorm &&
        [...inmoIdsSet].some((x) => {
          try {
            return norm(x) === inmoNombreNorm;
          } catch (e) {
            return false;
          }
        });

      if (!matchById && !matchByName) return false;
    }

    // ----- 4) Rango de fechas (fechaVenta) -----
    if (tMin != null && (fechaMs == null || fechaMs < tMin)) return false;
    if (tMax != null && (fechaMs == null || fechaMs > tMax)) return false;

    // ----- 5) Rango de fecha escritura programada (plazoEscritura) - Etapa 3 -----
    // Si plazoEscritura es null y hay filtro activo, no matchea
    if (tPlazoMin != null && (plazoEscrituraMs == null || plazoEscrituraMs < tPlazoMin)) return false;
    if (tPlazoMax != null && (plazoEscrituraMs == null || plazoEscrituraMs > tPlazoMax)) return false;

    // ----- 6) Moneda y rango de montos (AI-067) -----
    // Solo la moneda pactada de la venta, nunca la del plan (AI-071, #430). Una venta sin moneda en la
    // respuesta no coincide con un filtro de moneda ni con un rango: no se le asume una.
    const monedaVenta = monedaDeVenta(v);
    if (monedasSet && !monedasSet.has(monedaVenta)) return false;
    if ((nMin != null || nMax != null) && monedaVenta !== monedaRango) return false;
    if (nMin != null && (montoNum == null || montoNum < nMin)) return false;
    if (nMax != null && (montoNum == null || montoNum > nMax)) return false;

    return true;
  });
}

export default applyVentaFilters;
