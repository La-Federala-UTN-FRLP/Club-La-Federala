// Editor de lotes (#396): el payload lleva solo los campos modificados y, para los cambios
// comerciales, el valor que vio el formulario al abrirse.
import { describe, expect, it } from "vitest";
import { construirPayloadLote, controlesOcupacion, normalizarCopropietarioIds, validarOcupacionAntesDeGuardar } from "./lotePayload.js";

const INICIAL = {
  tipo: "Lote Venta",
  estado: "Disponible",
  subestado: "No Construido",
  numPartido: 62,
  partida: "",
  propietarioId: 5,
  copropietarioIds: [],
  inquilinoId: "",
  superficie: 450,
  precio: "1000.00",
  ocupacion: "NO_ALQUILADO",
  deuda: false,
  descripcion: "",
  ubicacionId: "",
  ubicacionCalle: "",
  ubicacionNumero: "",
  nombreEspacioComun: "",
  capacidad: "",
};

const armar = (cambios = {}, opciones = {}) =>
  construirPayloadLote({
    form: { ...INICIAL, ...cambios },
    inicial: INICIAL,
    detalle: { ubicacion: null, alquilerActivo: null, ...opciones.detalle },
    puedeEditarComercial: opciones.puedeEditarComercial ?? true,
    puedeVerDeuda: opciones.puedeVerDeuda ?? true,
    estadoEsDerivado: opciones.estadoEsDerivado ?? false,
  });

describe("construirPayloadLote", () => {
  it("sin cambios no envía nada", () => {
    expect(armar()).toEqual({});
  });

  it("una edición descriptiva no envía estado, precio ni ocupación", () => {
    expect(armar({ descripcion: "Frente al lago" })).toEqual({ descripcion: "Frente al lago" });
  });

  it("un cambio deshecho antes de guardar no se envía", () => {
    expect(armar({ precio: "1000", descripcion: "" })).toEqual({});
  });

  it("normaliza números: 1000 y '1000.00' son el mismo precio; un precio nuevo lleva el esperado", () => {
    expect(armar({ precio: 1000 })).toEqual({});
    expect(armar({ precio: "1200" })).toEqual({ precio: 1200, precioEsperado: 1000 });
  });

  it("vaciar el precio no lo envía (no se borra desde el editor)", () => {
    expect(armar({ precio: "" })).toEqual({});
  });

  it("cambiar el estado envía el estado elegido y el que vio el formulario", () => {
    expect(armar({ estado: "No Disponible" })).toEqual({ estado: "No Disponible", estadoEsperado: "Disponible" });
  });

  it("un estado derivado (Reservado, En Promoción, Con Prioridad) nunca se envía", () => {
    expect(armar({ estado: "Reservado" }, { estadoEsDerivado: true })).toEqual({});
  });

  it("alquilar envía ocupación, inquilino y el alquiler activo que vio (ninguno)", () => {
    expect(armar({ ocupacion: "ALQUILADO", inquilinoId: "8" })).toEqual({
      ocupacion: "ALQUILADO", inquilinoId: 8, alquilerActivoEsperadoId: null,
    });
  });

  it("finalizar el alquiler envía el id del alquiler activo que vio", () => {
    const inicial = { ...INICIAL, ocupacion: "ALQUILADO", inquilinoId: 8 };
    const payload = construirPayloadLote({
      form: { ...inicial, ocupacion: "NO_ALQUILADO" },
      inicial,
      detalle: { alquilerActivo: { id: 31 } },
      puedeEditarComercial: true,
      puedeVerDeuda: true,
      estadoEsDerivado: false,
    });
    expect(payload).toEqual({ ocupacion: "NO_ALQUILADO", alquilerActivoEsperadoId: 31 });
  });

  it("la deuda solo se envía si cambió y el rol puede verla", () => {
    expect(armar({ deuda: true })).toEqual({ deuda: true });
    expect(armar({ deuda: true }, { puedeVerDeuda: false })).toEqual({});
  });

  it("TECNICO: solo subestado y superficie modificados", () => {
    expect(armar({ subestado: "Construido", superficie: "500", precio: "1" }, { puedeEditarComercial: false }))
      .toEqual({ subestado: "Construido", superficie: 500 });
    expect(armar({}, { puedeEditarComercial: false })).toEqual({});
  });

  it("propietario y número de partido modificados se envían como números (el propietario, con la titularidad que vio)", () => {
    expect(armar({ propietarioId: "9", numPartido: "63" })).toEqual({
      propietarioId: 9, numPartido: 63, propietarioEsperadoId: 5, copropietarioIdsEsperados: [],
    });
  });
});

describe("ocupación en lotes No Disponible", () => {
  it("un lote No Disponible que ya estaba alquilado se puede guardar y pasar a No Disponible sin error", () => {
    const form = { ocupacion: "ALQUILADO", inquilinoId: 8, estado: "No Disponible" };
    // La ocupación no cambió: no se envía y no hay nada que validar.
    expect(validarOcupacionAntesDeGuardar({ estado: "No Disponible", estadoEsperado: "Disponible" }, form)).toBeNull();
  });

  it("pedir un alquiler nuevo en un lote No Disponible se rechaza antes de enviar", () => {
    const form = { ocupacion: "ALQUILADO", inquilinoId: 8, estado: "No Disponible" };
    expect(validarOcupacionAntesDeGuardar({ ocupacion: "ALQUILADO", inquilinoId: 8 }, form)).toEqual({
      campo: null, mensaje: "No se puede alquilar un lote en estado NO DISPONIBLE.",
    });
  });

  it("alquilar sin inquilino marca el campo", () => {
    expect(validarOcupacionAntesDeGuardar({ ocupacion: "ALQUILADO" }, { estado: "Disponible", inquilinoId: "" }))
      .toMatchObject({ campo: "inquilinoId" });
  });

  it("finalizar un alquiler en un lote No Disponible está permitido", () => {
    expect(validarOcupacionAntesDeGuardar({ ocupacion: "NO_ALQUILADO" }, { estado: "No Disponible" })).toBeNull();
    expect(controlesOcupacion({ puedeEditarComercial: true, estado: "No Disponible", alquiladoAlAbrir: true }))
      .toEqual({ puedeAlquilar: false, ocupacionEditable: true, inquilinoEditable: false });
  });

  it("un lote No Disponible sin alquiler no ofrece alquilar; uno disponible ofrece todo", () => {
    expect(controlesOcupacion({ puedeEditarComercial: true, estado: "No Disponible", alquiladoAlAbrir: false }))
      .toMatchObject({ ocupacionEditable: false });
    expect(controlesOcupacion({ puedeEditarComercial: true, estado: "Disponible", alquiladoAlAbrir: false }))
      .toEqual({ puedeAlquilar: true, ocupacionEditable: true, inquilinoEditable: true });
    expect(controlesOcupacion({ puedeEditarComercial: false, estado: "Disponible", alquiladoAlAbrir: true }))
      .toMatchObject({ ocupacionEditable: false, inquilinoEditable: false });
  });
});


describe("construirPayloadLote — copropietarios (#427)", () => {
  const conCopropietarios = (inicialIds, formIds, opciones = {}) =>
    construirPayloadLote({
      form: { ...INICIAL, copropietarioIds: formIds, ...opciones.form },
      inicial: { ...INICIAL, copropietarioIds: inicialIds },
      detalle: { ubicacion: null, alquilerActivo: null },
      puedeEditarComercial: opciones.puedeEditarComercial ?? true,
      puedeVerDeuda: true,
      estadoEsDerivado: false,
    });

  it("sin cambios en el conjunto no se envía (también si solo cambió el orden)", () => {
    expect(conCopropietarios([7, 8], [7, 8])).toEqual({});
    expect(conCopropietarios([7, 8], [8, 7])).toEqual({});
  });

  // PR #433: cada cambio de titularidad informa la que vio el formulario (principal y conjunto inicial).
  const vio = (copropietarioIdsEsperados) => ({ propietarioEsperadoId: 5, copropietarioIdsEsperados });

  it("agregar o quitar envía el conjunto completo, normalizado, con la titularidad que vio", () => {
    expect(conCopropietarios([7], [9, 7])).toEqual({ copropietarioIds: [7, 9], ...vio([7]) });
    expect(conCopropietarios([7, 8], [8])).toEqual({ copropietarioIds: [8], ...vio([7, 8]) });
    expect(conCopropietarios([7, 8], [])).toEqual({ copropietarioIds: [], ...vio([7, 8]) });
  });

  it("titularidad inicial vacía: la lista esperada es []", () => {
    expect(conCopropietarios([], [9])).toEqual({ copropietarioIds: [9], ...vio([]) });
  });

  it("los valores esperados son los iniciales normalizados (números, ordenados)", () => {
    expect(conCopropietarios(["8", 7], [7], { form: { propietarioId: "5" } })).toEqual({ copropietarioIds: [7], ...vio([7, 8]) });
  });

  it("cambiar solo el principal informa también los copropietarios que vio, sin enviarlos", () => {
    expect(conCopropietarios([7], [7], { form: { propietarioId: 9 } })).toEqual({ propietarioId: 9, ...vio([7]) });
  });

  it("una edición descriptiva no envía los copropietarios", () => {
    expect(conCopropietarios([7], [7], { form: { descripcion: "Con cerco" } })).toEqual({ descripcion: "Con cerco" });
  });

  it("promover un copropietario a principal envía ambos cambios y la titularidad original", () => {
    expect(conCopropietarios([7, 8], [8], { form: { propietarioId: 7 } })).toEqual({ propietarioId: 7, copropietarioIds: [8], ...vio([7, 8]) });
  });

  it("si el lote abierto no informó sus copropietarios (null) no se envía nada de la titularidad", () => {
    expect(conCopropietarios(null, [9])).toEqual({});
    expect(conCopropietarios(null, [], { form: { propietarioId: 9 } })).toEqual({});
    expect(conCopropietarios(null, [9], { form: { descripcion: "x" } })).toEqual({ descripcion: "x" });
  });

  it("TECNICO no envía copropietarios", () => {
    expect(conCopropietarios([7], [], { puedeEditarComercial: false })).toEqual({});
  });

  it("normalizarCopropietarioIds: números, sin repetidos ni vacíos, ordenados; null se conserva", () => {
    expect(normalizarCopropietarioIds(["9", 7, 7, "", null])).toEqual([7, 9]);
    expect(normalizarCopropietarioIds(undefined)).toBeNull();
  });
});
