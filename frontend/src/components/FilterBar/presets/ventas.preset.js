// src/components/FilterBar/presets/ventas.preset.js
export const ventasFilterPreset = {
  catalogs: {
    MONEDAS: ["USD", "ARS"],
    ESTADOS: ["INICIADA", "CON_BOLETO", "ESCRITURADO", "CANCELADA"],
    TIPO_PAGO: ["CONTADO", "TRANSFERENCIA", "FINANCIADO", "CHEQUE", "TARJETA"],
    // Incluimos "La Federala" para poder filtrar ventas sin inmobiliaria asociada
    INMOBILIARIAS: [
      "La Federala",
      "Andinolfi Inmobiliaria",
      "Andrea Gianfelice Inmb.",
      "Nicolas Spinosa Operaciones Inmobiliarias",
      "Martin Azcarate Negocios Inmobiliarios",
    ],
  },
  ranges: {
    fechaVenta: {
      minLimit: new Date("2020-01-01").getTime(),
      maxLimit: new Date("2030-12-31").getTime(),
      step: 86400000, // 1 día en ms
      unit: "días",
    },
    monto: { minLimit: 0, maxLimit: 1000000, step: 1000, unit: "USD" },
    // AI-067: el rango se aplica sobre una sola moneda; ARS necesita otra escala (sin conversión).
    montoARS: { minLimit: 0, maxLimit: 2000000000, step: 100000, unit: "ARS" },
    // Etapa 3: Rango de fecha para plazoEscritura (fecha escritura programada)
    plazoEscritura: {
      minLimit: new Date("2020-01-01").getTime(),
      maxLimit: new Date("2030-12-31").getTime(),
      step: 86400000, // 1 día en ms
      unit: "días",
    },
  },
  // Defaults en plural + compatibilidad legacy
  defaults: {
    q: "",
    estado: [],
    tipoPago: [],
    inmobiliarias: [],
    inmobiliaria: [], // legacy
    fechaVenta: { min: null, max: null },
    monto: { min: null, max: null },
    plazoEscritura: { min: null, max: null }, // Etapa 3: Fecha escritura programada (rango)
  },
};
