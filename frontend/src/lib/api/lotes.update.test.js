// Un conflicto del editor de lotes (#396: el lote cambió desde que se abrió el formulario, o una
// transición manual no permitida) llega al usuario con el mensaje del backend.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { http } from "../http/http";
import { updateLote } from "./lotes";

vi.mock("../http/http", () => ({ http: vi.fn() }));

const respuesta = (status, body) => ({ ok: status < 400, status, json: async () => body });

beforeEach(() => vi.clearAllMocks());

describe("updateLote", () => {
  it("envía el payload tal cual (solo los campos modificados)", async () => {
    http.mockResolvedValue(respuesta(200, { data: { id: 7, descripcion: "x" } }));

    await updateLote(7, { descripcion: "x" });

    expect(http).toHaveBeenCalledWith(expect.stringMatching(/\/7$/), { method: "PUT", body: { descripcion: "x" } });
  });

  it("un 409 se lanza con el mensaje del backend", async () => {
    const message = "El lote cambió desde que abriste el formulario (estado actual: Reservado). Revisá los datos y volvé a intentarlo.";
    http.mockResolvedValue(respuesta(409, { success: false, message }));

    await expect(updateLote(7, { estado: "No Disponible", estadoEsperado: "Disponible" })).rejects.toThrow(message);
  });

  it("el error informa el status para que el editor distinga un conflicto (PR #433)", async () => {
    http.mockResolvedValue(respuesta(409, { success: false, message: "El lote cambió desde que abriste el formulario." }));
    await expect(updateLote(7, { copropietarioIds: [], propietarioEsperadoId: 1, copropietarioIdsEsperados: [2] }))
      .rejects.toMatchObject({ statusCode: 409 });
  });
});
