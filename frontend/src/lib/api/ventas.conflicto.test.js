// La creación de una venta rechazada por el backend (R-04: reserva en contraoferta) se propaga como
// error con el mensaje recibido, sin mostrarse como éxito.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { http } from "../http/http";
import { createVenta } from "./ventas";

vi.mock("../http/http", () => ({
  http: vi.fn(),
  normalizeApiListResponse: (json) => (Array.isArray(json) ? json : json?.data ?? []),
}));

const respuesta = (status, body) => ({ ok: status < 400, status, json: async () => body });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("createVenta", () => {
  it("un 409 por contraoferta vigente se lanza con el mensaje del backend", async () => {
    const message = "No se puede concretar la venta mientras el lote tenga una reserva en contraoferta. Resolvé la negociación antes de continuar.";
    http.mockResolvedValue(respuesta(409, { success: false, code: "CONFLICT", message }));

    await expect(createVenta({ loteId: 3, monto: 900, compradores: [{ personaId: 1 }] })).rejects.toThrow(message);
  });

  it("sin cuerpo usa el mensaje genérico", async () => {
    http.mockResolvedValue({ ok: false, status: 409, json: async () => { throw new Error("sin json"); } });

    await expect(createVenta({ loteId: 3 })).rejects.toThrow("Error al crear la venta");
  });
});
