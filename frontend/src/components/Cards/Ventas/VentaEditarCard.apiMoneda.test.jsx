// #430: la venta CCLF-2026-15, registrada en ARS por 15.000.000, aparecía en USD en el panel de edición
// porque fromApi descartaba `moneda`. A diferencia de VentaMoneda.test.jsx, acá la venta llega por el
// módulo real de la API (solo `http` mockeado), igual que en la aplicación.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import VentaEditarCard from "./VentaEditarCard.jsx";
import { http } from "../../../lib/http/http";
import { fromApi } from "../../../lib/api/ventas.js";

vi.mock("../../../lib/http/http", () => ({
  http: vi.fn(),
  normalizeApiListResponse: (json) => (Array.isArray(json) ? json : json?.data ?? []),
}));
vi.mock("../../../lib/api/inmobiliarias.js", () => ({ getAllInmobiliarias: vi.fn().mockResolvedValue({ data: [] }) }));
vi.mock("../../../lib/api/personas.js", () => ({ getAllPersonas: vi.fn().mockResolvedValue({ data: [] }) }));

const ventaApi = (extra = {}) => ({
  id: 15,
  numero: "CCLF-2026-15",
  loteId: 3,
  lote: { id: 3, mapId: "L-3" },
  monto: "15000000",
  moneda: "ARS",
  estado: "INICIADA",
  estadoCobro: "PENDIENTE",
  estadoOperativo: "OPERATIVO",
  fechaVenta: "2026-01-10T12:00:00.000Z",
  compradores: [],
  planPagos: [],
  _count: { planPagos: 0, pagosRegistrados: 0 },
  ...extra,
});

const abrir = async (body) => {
  http.mockImplementation(async () => ({ ok: true, status: 200, json: async () => ({ success: true, data: body }) }));
  // Como en la app: la fila del listado (ya mapeada por fromApi) abre el editor, que además pide el detalle.
  const r = render(<VentaEditarCard open venta={fromApi(body)} inmobiliarias={[{ id: 1, nombre: "Inmo" }]} onCancel={() => {}} />);
  await waitFor(() => expect(screen.getByLabelText("Monto").value).toBe("15000000"));
  return r;
};

describe("VentaEditarCard con la venta leída por la API (#430)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("venta en ARS con plan: rótulo ARS, no USD", async () => {
    const { container } = await abrir(ventaApi({ planPagos: [{ id: 7, moneda: "ARS" }], _count: { planPagos: 1 } }));
    expect(container.querySelector(".venta-monto-currency").textContent).toBe("ARS");
  });

  it("venta en ARS con plan en USD: el rótulo sigue siendo el de la venta", async () => {
    const { container } = await abrir(ventaApi({ planPagos: [{ id: 7, moneda: "USD" }], _count: { planPagos: 1 } }));
    expect(container.querySelector(".venta-monto-currency").textContent).toBe("ARS");
  });

  it("venta directa en ARS sin financiación: aparece el selector, con ARS elegido", async () => {
    await abrir(ventaApi());
    const select = await screen.findByLabelText("Moneda");
    expect(select.value).toBe("ARS");
  });

  it("venta desde una reserva: sin selector (la moneda es la de la reserva)", async () => {
    const { container } = await abrir(ventaApi({ reservaConsumo: { id: 9 } }));
    expect(screen.queryByLabelText("Moneda")).toBeNull();
    expect(container.querySelector(".venta-monto-currency").textContent).toBe("ARS");
  });
});
