// #430: fromApi armaba la venta campo por campo sin `moneda` ni `reservaConsumo`, y todo el frontend
// (ficha, edición, tabla, filtros) la recibía sin moneda: una venta en ARS aparecía en USD. Estos tests
// pasan por el módulo real (solo `http` mockeado), a diferencia de los de las cards, que reciben la venta
// ya armada y por eso no lo detectaron.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { http } from "../http/http";
import { createVenta, fromApi, getAllVentas, getVentaById, updateVenta } from "./ventas";

vi.mock("../http/http", () => ({
  http: vi.fn(),
  normalizeApiListResponse: (json) => (Array.isArray(json) ? json : json?.data ?? []),
}));

const respuesta = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

const ventaApi = (extra = {}) => ({
  id: 15,
  numero: "CCLF-2026-15",
  loteId: 3,
  monto: "15000000",
  moneda: "ARS",
  estado: "INICIADA",
  estadoCobro: "PENDIENTE",
  estadoOperativo: "OPERATIVO",
  planPagos: [{ id: 7, moneda: "USD" }],
  reservaConsumo: { id: 9 },
  ...extra,
});

beforeEach(() => {
  vi.clearAllMocks();
});

describe("fromApi conserva la moneda de la venta (#430)", () => {
  it("copia moneda y reservaConsumo tal como vienen", () => {
    const v = fromApi(ventaApi());
    expect(v.moneda).toBe("ARS");
    expect(v.reservaConsumo).toEqual({ id: 9 });
    // La moneda del plan queda en el plan: no reemplaza a la de la venta.
    expect(v.planPagos).toEqual([{ id: 7, moneda: "USD" }]);
  });

  it.each([[undefined], [null], ["EUR"], [""]])("moneda %p: queda undefined, no se inventa", (moneda) => {
    expect(fromApi(ventaApi({ moneda })).moneda).toBeUndefined();
  });

  it("sin reservaConsumo (venta directa) no agrega la propiedad", () => {
    expect("reservaConsumo" in fromApi(ventaApi({ reservaConsumo: null }))).toBe(false);
  });
});

describe("los métodos de la API devuelven la moneda", () => {
  it("getVentaById (CCLF-2026-15 en ARS)", async () => {
    http.mockResolvedValue(respuesta({ success: true, data: ventaApi() }));
    const { data } = await getVentaById(15);
    expect([data.moneda, data.monto]).toEqual(["ARS", 15000000]);
  });

  it("getAllVentas", async () => {
    http.mockResolvedValue(respuesta({ success: true, data: [ventaApi(), ventaApi({ id: 16, moneda: "USD" })] }));
    const { data } = await getAllVentas();
    expect(data.map((v) => v.moneda)).toEqual(["ARS", "USD"]);
  });

  it("createVenta envía la moneda del payload y devuelve la de la respuesta", async () => {
    http.mockResolvedValue(respuesta({ success: true, data: ventaApi() }, 201));
    const { data } = await createVenta({ loteId: 3, monto: 15000000, moneda: "ARS" });
    expect(http.mock.calls[0][1].body.moneda).toBe("ARS");
    expect(data.moneda).toBe("ARS");
  });

  it("updateVenta envía moneda (rectificación) y devuelve la de la respuesta", async () => {
    http.mockResolvedValue(respuesta({ success: true, data: ventaApi({ moneda: "USD", monto: "15000" }) }));
    const { data } = await updateVenta(15, { moneda: "USD", monto: 15000 });
    expect(http.mock.calls[0][1].body).toMatchObject({ moneda: "USD", monto: 15000 });
    expect(data.moneda).toBe("USD");
  });

  it("updateVenta sin moneda en el payload no la envía", async () => {
    http.mockResolvedValue(respuesta({ success: true, data: ventaApi() }));
    await updateVenta(15, { tipoPago: "CONTADO" });
    expect("moneda" in http.mock.calls[0][1].body).toBe(false);
  });
});
