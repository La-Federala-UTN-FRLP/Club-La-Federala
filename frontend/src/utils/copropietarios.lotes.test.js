// Copropietarios de un lote (#427) en el frontend: la búsqueda y el filtro de texto encuentran el lote
// por un copropietario, la tabla muestra "Nombre principal + N" y un 400 de validación llega con su
// detalle en lugar de "Datos inválidos".
import { beforeEach, describe, expect, it, vi } from "vitest";
import { applyLoteFilters } from "./applyLoteFilters";
import { getLoteSearchFields } from "./search/fields/loteSearchFields";
import { getPropietarioResumen } from "../components/Table/TablaLotes/utils/getters";
import { http } from "../lib/http/http";
import { createLote, mensajeErrorApi, updateLote } from "../lib/api/lotes";

vi.mock("../lib/http/http", () => ({ http: vi.fn() }));

const lote = (extra = {}) => ({
  id: 1,
  mapId: "Lote3-2",
  propietario: { id: 5, nombre: "Pedro", apellido: "Principal", identificadorTipo: "DNI", identificadorValor: "500" },
  copropietarios: [
    { id: 7, nombre: "Ana", apellido: "Copro", identificadorTipo: "DNI", identificadorValor: "700" },
    { id: 8, razonSocial: "Sociedad SA", identificadorTipo: "CUIT", identificadorValor: "30123" },
  ],
  ...extra,
});

describe("búsqueda por copropietario", () => {
  it("los campos buscables incluyen nombre, razón social y documento de los copropietarios", () => {
    const campos = getLoteSearchFields(lote());
    expect(campos).toEqual(expect.arrayContaining(["Pedro Principal", "Ana Copro", "700", "DNI 700", "Sociedad SA", "CUIT 30123"]));
  });

  it("sin copropietarios sigue buscando por el principal", () => {
    expect(getLoteSearchFields(lote({ copropietarios: [] }))).toEqual(expect.arrayContaining(["Pedro Principal"]));
  });

  it("el filtro de texto encuentra el lote por un copropietario y no por una persona ajena", () => {
    const lotes = [lote(), lote({ id: 2, mapId: "Lote4-2", copropietarios: [] })];
    expect(applyLoteFilters(lotes, { q: "copro" }).map((l) => l.id)).toEqual([1]);
    expect(applyLoteFilters(lotes, { q: "sociedad" }).map((l) => l.id)).toEqual([1]);
    expect(applyLoteFilters(lotes, { q: "30123" }).map((l) => l.id)).toEqual([1]);
    expect(applyLoteFilters(lotes, { q: "inexistente" })).toEqual([]);
  });
});

describe("columna Propietario", () => {
  it("muestra el principal y la cantidad de copropietarios", () => {
    expect(getPropietarioResumen(lote())).toBe("Pedro Principal + 2");
  });

  it("sin copropietarios (o sin el dato) muestra solo el principal", () => {
    expect(getPropietarioResumen(lote({ copropietarios: [] }))).toBe("Pedro Principal");
    expect(getPropietarioResumen(lote({ copropietarios: undefined }))).toBe("Pedro Principal");
  });
});

describe("errores 400 del alta y la edición de lotes", () => {
  const respuesta = (status, body) => ({ ok: status < 400, status, json: async () => body });
  const invalido = {
    success: false,
    message: "Datos inválidos",
    errors: [{ field: "copropietarioIds", message: "El propietario principal no puede figurar también como copropietario" }],
  };

  beforeEach(() => vi.clearAllMocks());

  it("mensajeErrorApi prefiere el detalle de validación y si no hay usa el mensaje", () => {
    expect(mensajeErrorApi(invalido, "x")).toBe("El propietario principal no puede figurar también como copropietario");
    expect(mensajeErrorApi({ message: "Copropietario no encontrado (personaId: 9)" }, "x")).toBe("Copropietario no encontrado (personaId: 9)");
    expect(mensajeErrorApi({}, "Error al crear lote")).toBe("Error al crear lote");
  });

  it("createLote y updateLote lanzan el detalle (el alta conserva el status)", async () => {
    http.mockResolvedValue(respuesta(400, invalido));
    await expect(createLote({ copropietarioIds: [5], propietarioId: 5 })).rejects.toMatchObject({
      message: "El propietario principal no puede figurar también como copropietario",
      statusCode: 400,
    });
    await expect(updateLote(1, { copropietarioIds: [5] })).rejects.toThrow("El propietario principal no puede figurar también como copropietario");
  });
});
