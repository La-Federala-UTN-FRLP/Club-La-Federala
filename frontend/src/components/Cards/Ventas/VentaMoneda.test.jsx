// #355 (AI-067): el monto de la venta se muestra en la moneda de su plan vigente, sin conversión, en el
// detalle, el listado y la edición. Sin moneda determinada (planes vigentes de monedas distintas) no se
// elige una. La venta sin plan conserva el comportamiento de cada pantalla (decisión pendiente).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import VentaVerCard from "./VentaVerCard.jsx";
import VentaEditarCard from "./VentaEditarCard.jsx";
import { ventasTablePreset } from "../../Table/TablaVentas/presets/ventas.table.jsx";
import { getVentaById } from "../../../lib/api/ventas.js";

vi.mock("../../../lib/api/ventas.js", () => ({
  getVentaById: vi.fn(),
  updateVenta: vi.fn(),
}));
vi.mock("../../../lib/api/inmobiliarias.js", () => ({ getAllInmobiliarias: vi.fn().mockResolvedValue({ data: [] }) }));
vi.mock("../../../lib/api/personas.js", () => ({ getAllPersonas: vi.fn().mockResolvedValue({ data: [] }) }));

// toLocaleString usa espacios duros entre el símbolo y el número.
const texto = (s) => String(s).replace(/\u00a0/g, " ");

const venta = (extra = {}) => ({
  id: 1,
  numero: "Venta-Consumo-Reserva",
  monto: 18000,
  estado: "INICIADA",
  estadoCobro: "PENDIENTE",
  estadoOperativo: "OPERATIVO",
  fechaVenta: "2026-01-10T12:00:00.000Z",
  compradores: [],
  lote: { id: 3, mapId: "L-3" },
  planPagos: [],
  ...extra,
});

const CASOS = {
  ars: venta({ planPagos: [{ id: 7, moneda: "ARS" }] }),
  usd: venta({ planPagos: [{ id: 7, moneda: "USD" }] }),
  sinPlan: venta(),
  ambigua: venta({ planPagos: [{ id: 7, moneda: "ARS" }, { id: 8, moneda: "USD" }] }),
  centavos: venta({ monto: 18000.5, planPagos: [{ id: 7, moneda: "USD" }] }),
};

async function montoEnDetalle(v) {
  getVentaById.mockResolvedValue({ data: v });
  render(<VentaVerCard open venta={v} onClose={() => {}} />);
  await waitFor(() => expect(getVentaById).toHaveBeenCalled());
  const etiqueta = await screen.findByText("MONTO");
  return texto(etiqueta.parentElement.textContent.replace("MONTO", "")).trim();
}

function montoEnListado(v) {
  const columna = ventasTablePreset.makeColumns({}).find((c) => c.id === "monto");
  return texto(columna.accessor(v));
}

describe("monto de la venta en la moneda del plan (#355)", () => {
  beforeEach(() => vi.clearAllMocks());

  describe("detalle (VentaVerCard)", () => {
    it("plan en ARS: pesos, no US$", async () => {
      expect(await montoEnDetalle(CASOS.ars)).toBe("$ 18.000,00");
    });
    it("plan en USD: dólares", async () => {
      expect(await montoEnDetalle(CASOS.usd)).toBe("US$ 18.000,00");
    });
    it("con centavos: no redondea al entero", async () => {
      expect(await montoEnDetalle(CASOS.centavos)).toBe("US$ 18.000,50");
    });
    it("planes vigentes de monedas distintas: importe sin símbolo", async () => {
      expect(await montoEnDetalle(CASOS.ambigua)).toBe("18.000,00");
    });
    it("sin plan: USD como el alta (sin cambio de regla)", async () => {
      expect(await montoEnDetalle(CASOS.sinPlan)).toBe("US$ 18.000,00");
    });
  });

  describe("listado (TablaVentas)", () => {
    it.each([
      ["ars", "$ 18.000,00"],
      ["usd", "US$ 18.000,00"],
      ["centavos", "US$ 18.000,50"],
      ["ambigua", "18.000,00"],
      ["sinPlan", "18.000,00"],
    ])("%s → %s", (caso, esperado) => {
      expect(montoEnListado(CASOS[caso])).toBe(esperado);
    });
  });

  describe("edición (VentaEditarCard): moneda junto al monto", () => {
    const monedaJunto = async (v) => {
      getVentaById.mockResolvedValue({ data: v });
      const { container } = render(
        <VentaEditarCard open venta={v} inmobiliarias={[{ id: 1, nombre: "Inmo" }]} onCancel={() => {}} />
      );
      await waitFor(() => expect(getVentaById).toHaveBeenCalled());
      return container.querySelector(".venta-monto-currency").textContent;
    };

    it.each([
      ["ars", "ARS"],
      ["usd", "USD"],
      ["ambigua", ""],
      ["sinPlan", "USD"],
    ])("%s → \"%s\"", async (caso, esperado) => {
      expect(await monedaJunto(CASOS[caso])).toBe(esperado);
    });
  });
});

// AI-067: la venta tiene moneda propia (Venta.moneda), autoritativa con o sin plan.
describe("moneda pactada de la venta (AI-067)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("venta directa en ARS sin plan: detalle y listado en pesos", async () => {
    const v = venta({ moneda: "ARS", monto: 45600000.5 });
    expect(await montoEnDetalle(v)).toMatch(/^\$ 45\.600\.000,50$/);
    expect(montoEnListado(v)).toMatch(/45\.600\.000,50/);
    expect(montoEnListado(v)).not.toMatch(/US\$/);
  });

  const editar = async (v) => {
    getVentaById.mockResolvedValue({ data: v });
    const r = render(<VentaEditarCard open venta={v} inmobiliarias={[{ id: 1, nombre: "Inmo" }]} onCancel={() => {}} />);
    await waitFor(() => expect(getVentaById).toHaveBeenCalled());
    return r;
  };

  it("venta directa sin financiación: la moneda se elige junto al monto y al cambiarla se vacía el importe", async () => {
    const { container } = await editar(venta({ moneda: "USD", _count: { planPagos: 0 } }));
    const select = await screen.findByLabelText("Moneda");
    const input = screen.getByLabelText("Monto");
    expect(input.value).toBe("18000");
    const { fireEvent } = await import("@testing-library/react");
    fireEvent.change(select, { target: { value: "ARS" } });
    expect(select.value).toBe("ARS");
    expect(input.value).toBe("");
    expect(container.querySelector(".venta-monto-currency")).toBeNull();
  });

  it.each([
    ["desde una reserva", { reservaConsumo: { id: 9 } }],
    ["con planes (aunque no haya vigente)", { _count: { planPagos: 1 } }],
    ["con plan vigente", { planPagos: [{ id: 7, moneda: "ARS" }], _count: { planPagos: 1 } }],
  ])("moneda heredada o comprometida (%s): no se ofrece cambiarla", async (_caso, extra) => {
    const { container } = await editar(venta({ moneda: "ARS", ...extra }));
    await waitFor(() => expect(container.querySelector(".venta-monto-currency")).not.toBeNull());
    expect(screen.queryByLabelText("Moneda")).toBeNull();
  });
});
