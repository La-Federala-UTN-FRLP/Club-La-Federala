// createOferta (#394): un rechazo del backend se propaga como error con su mensaje, en lugar de
// mostrarse como "Operación realizada con éxito".
import { beforeEach, describe, expect, it, vi } from "vitest";
import { httpJson } from "../http/http";
import { createOferta } from "./reservas";

vi.mock("../http/http", () => ({
  http: vi.fn(),
  httpJson: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});

describe("createOferta", () => {
  it("con éxito devuelve los datos de la oferta", async () => {
    httpJson.mockResolvedValue({ success: true, data: { id: 3 }, message: "ok" });

    await expect(createOferta(7, { monto: 900, action: "ACEPTAR" })).resolves.toEqual({
      success: true,
      data: { id: 3 },
      message: "ok",
    });
    expect(httpJson).toHaveBeenCalledWith("/reservas/7/ofertas", { method: "POST", body: { monto: 900, action: "ACEPTAR" } });
  });

  it("un 409 del backend se lanza con el mensaje recibido", async () => {
    const message = "La reserva cambió mientras se procesaba la operación: otra operación la modificó. Volvé a intentarlo.";
    httpJson.mockResolvedValue({ success: false, code: "CONFLICT", message });

    await expect(createOferta(7, { monto: 900, action: "ACEPTAR" })).rejects.toThrow(message);
  });

  it("sin mensaje usa uno genérico", async () => {
    httpJson.mockResolvedValue({ success: false });

    await expect(createOferta(7, { monto: 1, action: "RECHAZAR" })).rejects.toThrow("Error al registrar la oferta");
  });
});
