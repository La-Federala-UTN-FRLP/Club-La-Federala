import { beforeEach, expect, it, vi } from "vitest";
import { http } from "../http/http";
import { getAllInmobiliarias } from "./inmobiliarias";

vi.mock("../http/http", async (importOriginal) => ({
  ...await importOriginal(),
  http: vi.fn(),
}));

beforeEach(() => vi.resetAllMocks());

it.each([undefined, "OPERATIVO", "ELIMINADO"])("serializa el estado %s con el contrato del listado", async (estadoOperativo) => {
  http.mockResolvedValue({ ok: true, json: async () => ({ data: { inmobiliarias: [], total: 0 } }) });

  await getAllInmobiliarias({ estadoOperativo });

  const query = estadoOperativo ? `?estadoOperativo=${estadoOperativo}` : "";
  expect(http).toHaveBeenCalledWith(`/inmobiliarias${query}`, { method: "GET" });
});

it("usa el total anidado de la API para las inmobiliarias del estado pedido", async () => {
  http.mockResolvedValue({
    ok: true,
    json: async () => ({
      success: true,
      data: { inmobiliarias: [{ idInmobiliaria: 1, nombre: "Agencia Norte", estado: "ELIMINADO" }], total: 1 },
    }),
  });

  const result = await getAllInmobiliarias({ estadoOperativo: "ELIMINADO" });

  expect(result.data).toEqual([expect.objectContaining({ id: 1, estado: "ELIMINADO" })]);
  expect(result.meta.total).toBe(1);
});
