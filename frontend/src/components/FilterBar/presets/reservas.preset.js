// src/components/FilterBar/presets/reservas.preset.js
// Preset de configuración para filtros de reservas

export const reservasFilterPreset = {
  catalogs: {
    // Estados: dejalo vacío si los vas a inyectar desde el container;
    // o completalo acá con tus 9 estados reales
    ESTADOS: [
      "ACTIVA",
      "CANCELADA",
      "ACEPTADA",
      "RECHAZADA",
      "EXPIRADA",
      "CONTRAOFERTA",
    ],
    // Reutilizamos los nombres tal cual, así no sale [Object Object]
    INMOBILIARIAS: [
      "La Federala",
      "Andinolfi Inmobiliaria",
      "Andrea Gianfelice Inmb.",
      "Nicolas Spinosa Operaciones Inmobiliarias",
      "Martin Azcarate Negocios Inmobiliarios",
    ],
    // AI-080: moneda de la seña.
    MONEDAS_SENA: ["USD", "ARS"],
  },

  ranges: {
    // Igual que fechaVenta en ventas, pero para reservas
    fechaReserva: {
      minLimit: new Date("2020-01-01").getTime(),
      maxLimit: new Date("2030-12-31").getTime(),
      step: 86400000, // 1 día
      unit: "",
    },
    // NUEVO: fecha de creación
    fechaFinReserva: {
      minLimit: new Date("2020-01-01").getTime(),
      maxLimit: new Date("2030-12-31").getTime(),
      step: 86400000,
      unit: "",
    },
    // AI-080: el rango de seña se aplica sobre una sola moneda (la elegida o USD), con su propia
    // escala; no se convierte.
    seña: {
      minLimit: 0,
      maxLimit: 20000,
      step: 100,
      unit: "USD",
    },
    señaARS: {
      minLimit: 0,
      maxLimit: 50000000,
      step: 10000,
      unit: "ARS",
    },
  },

  // Defaults coherentes con FilterBarBase
  defaults: {
    q: "",
    estado: [],
    inmobiliarias: [],
    fechaReserva: { min: null, max: null },
    fechaFinReserva: { min: null, max: null },
    monedaSena: null,
    seña: { min: null, max: null },
  },
};

export default reservasFilterPreset;
