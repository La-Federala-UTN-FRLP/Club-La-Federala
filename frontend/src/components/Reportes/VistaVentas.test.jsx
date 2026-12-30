// Ventas por período en una sola moneda (#446).
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { exportarReporte, getVentas } from "../../lib/api/reportes";
import { TEXTO_DESACTUALIZADO } from "./etiquetas";
import VistaVentas from "./VistaVentas";

vi.mock("../../lib/api/reportes", () => ({ getVentas: vi.fn(), exportarReporte: vi.fn() }));

vi.mock("./useCatalogoFracciones", () => ({
  default: () => ({ fracciones: [], errorFracciones: null, truncado: false, totalFracciones: 0 }),
}));

vi.mock("../../app/providers/ToastProvider", () => ({ useToast: () => ({ error: vi.fn() }) }));

const CERO = { cantidad: 0, monto: "0.00", cantidadAnterior: 0, montoAnterior: "0.00" };

const respuesta = (moneda, tarjetas, filas) => ({
  corte: "2026-11-24", moneda,
  periodo: { desde: "2026-11-01", hasta: "2026-11-30" },
  periodoAnterior: { desde: "2026-10-02", hasta: "2026-10-31" },
  tarjetas, filas,
});

const fila = (ventaId, moneda, monto) => ({
  ventaId, numero: `CCLF-2026-${ventaId}`, loteId: 501, loteNumero: 1, fraccionId: 10, fraccion: 2,
  estado: "INICIADA", fechaAlta: "2026-11-05", fechaEscritura: null, fechaCancelacion: null,
  moneda, monto, enlace: `/ventas?openId=${ventaId}`,
});

const EN_USD = respuesta(
  "USD",
  {
    iniciadas: { cantidad: 1, monto: "85000.00", cantidadAnterior: 2, montoAnterior: "120000.50" },
    escrituradas: CERO,
    canceladas: CERO,
  },
  [fila(601, "USD", "85000.00")]
);
const EN_ARS = respuesta(
  "ARS",
  {
    iniciadas: { cantidad: 2, monto: "38500000.00", cantidadAnterior: 1, montoAnterior: "9000000.50" },
    escrituradas: { cantidad: 3, monto: "41000000.00", cantidadAnterior: 4, montoAnterior: "52000000.00" },
    canceladas: { cantidad: 5, monto: "63000000.00", cantidadAnterior: 6, montoAnterior: "74000000.00" },
  },
  [fila(701, "ARS", "30000000.00"), fila(702, "ARS", "8500000.00")]
);

// Intl separa el código del monto con un espacio duro; toHaveTextContent no lo necesita, pero
// comparar el textContent completo sí.
const texto = (el) => el.textContent.replace(/\s+/g, " ").trim();
const tarjeta = (titulo) => screen.getByRole("heading", { name: titulo }).closest(".reporte-venta-kpi");
const moneda = (nombre) => screen.getByRole("radio", { name: nombre });
const generar = () => userEvent.click(screen.getByRole("button", { name: "Generar reporte" }));

const montar = () =>
  render(
    <MemoryRouter>
      <VistaVentas />
    </MemoryRouter>
  );

describe("VistaVentas: una sola moneda", () => {
  beforeEach(() => {
    vi.mocked(getVentas).mockReset();
    vi.mocked(exportarReporte).mockReset();
    vi.mocked(getVentas).mockImplementation(async (f) => (f.moneda === "ARS" ? EN_ARS : EN_USD));
  });

  it("USD viene elegido y se envía al generar", async () => {
    montar();
    expect(screen.getByRole("radiogroup", { name: "Moneda" })).toBeInTheDocument();
    expect(moneda("USD")).toBeChecked();
    expect(getVentas).not.toHaveBeenCalled();

    await generar();
    expect(await screen.findByText("Ventas en USD")).toBeInTheDocument();
    expect(getVentas).toHaveBeenCalledTimes(1);
    expect(vi.mocked(getVentas).mock.calls[0][0]).toMatchObject({ moneda: "USD" });
    expect(texto(tarjeta("Ventas iniciadas"))).toContain("USD 85.000,00");
    expect(texto(tarjeta("Ventas iniciadas"))).toContain("Período anterior: 2 · USD 120.000,50");
    expect(screen.getByText("1 venta del período")).toBeInTheDocument();
  });

  it("con ARS, las tres tarjetas, el período anterior y la tabla están en ARS", async () => {
    const { container } = montar();
    await userEvent.click(moneda("ARS"));
    // Tocar el selector no consulta: eso lo hace Generar.
    expect(getVentas).not.toHaveBeenCalled();
    await generar();
    expect(await screen.findByText("Ventas en ARS")).toBeInTheDocument();
    expect(vi.mocked(getVentas).mock.calls[0][0]).toMatchObject({ moneda: "ARS" });

    for (const [titulo, cantidad, monto, anterior] of [
      ["Ventas iniciadas", "2", "ARS 38.500.000,00", "1 · ARS 9.000.000,50"],
      ["Escrituras firmadas", "3", "ARS 41.000.000,00", "4 · ARS 52.000.000,00"],
      ["Cancelaciones", "5", "ARS 63.000.000,00", "6 · ARS 74.000.000,00"],
    ]) {
      expect(within(tarjeta(titulo)).getByText(cantidad)).toBeInTheDocument();
      expect(texto(tarjeta(titulo))).toContain(monto);
      expect(texto(tarjeta(titulo))).toContain(`Período anterior: ${anterior}`);
    }
    expect(screen.getByText("2 ventas del período")).toBeInTheDocument();
    const resultado = texto(container.querySelector(".reporte-resultado"));
    expect(resultado).toContain("ARS 30.000.000,00");
    expect(resultado).toContain("ARS 8.500.000,00");
    expect(resultado).not.toContain("USD");
  });

  it("cambiar el selector sin generar no altera los montos y marca el reporte como desactualizado", async () => {
    const { container } = montar();
    await generar();
    await screen.findByText("Ventas en USD");
    const resultado = () => texto(container.querySelector(".reporte-resultado"));
    const antes = resultado();
    expect(antes).toContain("USD 85.000,00");
    expect(screen.queryByText(TEXTO_DESACTUALIZADO)).not.toBeInTheDocument();

    await userEvent.click(moneda("ARS"));
    expect(moneda("ARS")).toBeChecked();
    expect(resultado()).toBe(antes);
    expect(screen.getByText(TEXTO_DESACTUALIZADO)).toBeInTheDocument();
    expect(getVentas).toHaveBeenCalledTimes(1);

    await generar();
    expect(await screen.findByText("Ventas en ARS")).toBeInTheDocument();
    expect(screen.queryByText(TEXTO_DESACTUALIZADO)).not.toBeInTheDocument();
  });

  it("exportar usa la moneda aplicada, no la del borrador", async () => {
    // Se rechaza para no depender de la descarga del navegador, que jsdom no implementa.
    vi.mocked(exportarReporte).mockRejectedValue(new Error("sin descarga"));
    montar();
    await generar();
    await screen.findByText("Ventas en USD");
    await userEvent.click(moneda("ARS"));
    await userEvent.click(screen.getByRole("button", { name: "Exportar a Excel" }));

    expect(exportarReporte).toHaveBeenCalledTimes(1);
    const [ruta, filtros] = vi.mocked(exportarReporte).mock.calls[0];
    expect(ruta).toBe("ventas");
    expect(filtros).toEqual(vi.mocked(getVentas).mock.calls[0][0]);
    expect(filtros.moneda).toBe("USD");
  });

  it("sin ventas en la moneda elegida: las tres tarjetas en cero y la tabla vacía", async () => {
    vi.mocked(getVentas).mockResolvedValue(
      respuesta("ARS", { iniciadas: CERO, escrituradas: CERO, canceladas: CERO }, [])
    );
    montar();
    await userEvent.click(moneda("ARS"));
    await generar();
    await screen.findByText("Ventas en ARS");
    for (const titulo of ["Ventas iniciadas", "Escrituras firmadas", "Cancelaciones"]) {
      expect(texto(tarjeta(titulo))).toContain("ARS 0,00");
      expect(texto(tarjeta(titulo))).toContain("Período anterior: 0 · ARS 0,00");
    }
    expect(screen.getByText("0 ventas del período")).toBeInTheDocument();
    expect(screen.getByText("No hay registros para estos filtros")).toBeInTheDocument();
  });
});
