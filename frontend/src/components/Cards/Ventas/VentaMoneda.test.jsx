// #355 (AI-067) y #430 (AI-071): el monto de la venta se muestra en su moneda pactada (`venta.moneda`),
// sin conversión, en el detalle, el listado y la edición. El plan tiene moneda propia y puede ser otra:
// nunca reemplaza a la de la venta. Sin moneda en la respuesta no se asume ninguna.
// Antes (AI-067, fase A) estos casos tomaban la moneda del plan vigente; se reescribieron porque esa
// regla ya no vale: una venta en USD con plan en ARS se muestra en USD.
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
  ars: venta({ moneda: "ARS", planPagos: [{ id: 7, moneda: "ARS" }] }),
  usd: venta({ moneda: "USD", planPagos: [{ id: 7, moneda: "USD" }] }),
  // #430: la venta en USD con el plan en ARS se muestra en USD (antes tomaba la del plan).
  usdPlanArs: venta({ moneda: "USD", planPagos: [{ id: 7, moneda: "ARS" }] }),
  arsPlanUsd: venta({ moneda: "ARS", planPagos: [{ id: 7, moneda: "USD" }] }),
  sinPlan: venta({ moneda: "USD" }),
  // Respuesta sin moneda: no se asume ninguna, aunque el plan tenga una.
  sinMoneda: venta({ planPagos: [{ id: 7, moneda: "ARS" }] }),
  centavos: venta({ moneda: "USD", monto: 18000.5, planPagos: [{ id: 7, moneda: "USD" }] }),
};

async function montoEnDetalle(v) {
  getVentaById.mockResolvedValue({ data: v });
  render(<VentaVerCard open venta={v} onClose={() => {}} />);
  await waitFor(() => expect(getVentaById).toHaveBeenCalled());
  const etiqueta = await screen.findByText("MONTO");
  return texto(etiqueta.parentElement.textContent.replace("MONTO", "")).trim();
}

async function planEnDetalle(v) {
  getVentaById.mockResolvedValue({ data: v });
  render(<VentaVerCard open venta={v} onClose={() => {}} />);
  await waitFor(() => expect(getVentaById).toHaveBeenCalled());
  const etiqueta = await screen.findByText("PLAN DE PAGOS");
  return etiqueta.parentElement.textContent.replace("PLAN DE PAGOS", "").trim();
}

function montoEnListado(v) {
  const columna = ventasTablePreset.makeColumns({}).find((c) => c.id === "monto");
  return texto(columna.accessor(v));
}

describe("monto de la venta en su moneda pactada, no en la del plan (#355, #430)", () => {
  beforeEach(() => vi.clearAllMocks());

  describe("detalle (VentaVerCard)", () => {
    it.each([
      ["ars", "$ 18.000,00"],
      ["usd", "US$ 18.000,00"],
      ["usdPlanArs", "US$ 18.000,00"],
      ["arsPlanUsd", "$ 18.000,00"],
      ["centavos", "US$ 18.000,50"],
      ["sinPlan", "US$ 18.000,00"],
      ["sinMoneda", "18.000,00"],
    ])("%s → %s", async (caso, esperado) => {
      expect(await montoEnDetalle(CASOS[caso])).toBe(esperado);
    });

    it.each([
      ["usd", "Vigente, en USD"],
      ["usdPlanArs", "Vigente, en ARS (la venta está en USD)"],
      ["sinPlan", "Sin plan vigente"],
    ])("plan de pagos aparte, con su moneda: %s → %s", async (caso, esperado) => {
      expect(await planEnDetalle(CASOS[caso])).toBe(esperado);
    });
  });

  describe("listado (TablaVentas)", () => {
    it.each([
      ["ars", "$ 18.000,00"],
      ["usd", "US$ 18.000,00"],
      ["usdPlanArs", "US$ 18.000,00"],
      ["arsPlanUsd", "$ 18.000,00"],
      ["centavos", "US$ 18.000,50"],
      ["sinPlan", "US$ 18.000,00"],
      ["sinMoneda", "18.000,00"],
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
      ["usdPlanArs", "USD"],
      ["arsPlanUsd", "ARS"],
      ["sinMoneda", ""],
    ])("%s → \"%s\"", async (caso, esperado) => {
      expect(await monedaJunto(CASOS[caso])).toBe(esperado);
    });

    it("plan en otra moneda: el monto no queda bloqueado (no se armó sobre él); en la misma, sí", async () => {
      getVentaById.mockResolvedValue({ data: CASOS.usdPlanArs });
      const r1 = render(<VentaEditarCard open venta={CASOS.usdPlanArs} inmobiliarias={[]} onCancel={() => {}} />);
      await waitFor(() => expect(getVentaById).toHaveBeenCalled());
      expect(screen.getByLabelText("Monto").disabled).toBe(false);
      r1.unmount();
      getVentaById.mockResolvedValue({ data: CASOS.usd });
      render(<VentaEditarCard open venta={CASOS.usd} inmobiliarias={[]} onCancel={() => {}} />);
      await waitFor(() => expect(screen.getByLabelText("Monto").disabled).toBe(true));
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

// AI-080 (#447): la seña de la reserva consumida puede estar en otra moneda que la venta.
describe("seña de la reserva consumida en el detalle (VentaVerCard)", () => {
  beforeEach(() => vi.clearAllMocks());

  it("se muestra en su propia moneda y no altera el monto de la venta", async () => {
    const v = venta({ moneda: "USD", reservaConsumo: { id: 3, sena: 1500000, monedaSena: "ARS" } });
    expect(await montoEnDetalle(v)).toBe("US$ 18.000,00");
    expect(texto(screen.getByText("SEÑA").parentElement.textContent)).toContain("$ 1.500.000,00");
    expect(texto(screen.getByText("SEÑA").parentElement.textContent)).not.toContain("US$");
  });

  it("una venta sin reserva no muestra la fila", async () => {
    await montoEnDetalle(venta({ moneda: "USD" }));
    expect(screen.queryByText("SEÑA")).toBeNull();
  });
});
