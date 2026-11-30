// Integración de la paginación con un reporte real: la tabla pagina, pero los totales y la
// exportación siguen usando la lista completa y los filtros aplicados.
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { exportarReporte, getInventario } from "../../lib/api/reportes";
import VistaInventario from "./VistaInventario";

vi.mock("../../lib/api/reportes", () => ({
  getInventario: vi.fn(),
  exportarReporte: vi.fn(),
}));

vi.mock("./useCatalogoFracciones", () => ({
  default: () => ({ fracciones: [], errorFracciones: null, truncado: false, totalFracciones: 0 }),
}));

vi.mock("../../app/providers/ToastProvider", () => ({
  useToast: () => ({ error: vi.fn() }),
}));

vi.mock("../../lib/descargas", () => ({ descargarBlob: vi.fn() }));

const TOTAL = 300;

/** Respuesta de inventario con `n` lotes disponibles (un objeto nuevo por llamada). */
const respuestaInventario = (n = TOTAL) => ({
  corte: "2026-11-30",
  totales: {
    ofrecibles: n,
    porEstado: [{ estado: "DISPONIBLE", cantidad: n }],
    porFraccion: [],
    porSubestado: [],
  },
  filas: Array.from({ length: n }, (_, i) => ({
    loteId: i + 1,
    fraccion: 1,
    numero: i + 1,
    estado: "DISPONIBLE",
    subestado: "NO_CONSTRUIDO",
    precio: 1000,
    enlace: `/lotes/${i + 1}`,
  })),
});

const renderVista = () =>
  render(
    <MemoryRouter>
      <VistaInventario />
    </MemoryRouter>
  );

describe("VistaInventario paginada", () => {
  beforeEach(() => {
    vi.mocked(getInventario).mockReset();
    vi.mocked(exportarReporte).mockReset();
    vi.mocked(getInventario).mockImplementation(async () => respuestaInventario());
    vi.mocked(exportarReporte).mockResolvedValue({ blob: new Blob(), nombre: "x.xlsx" });
  });

  it("los totales cuentan los 300 lotes aunque la tabla muestre 25", async () => {
    const { container } = renderVista();

    expect(await screen.findByText(`Mostrando 1–25 de ${TOTAL}`)).toBeInTheDocument();
    expect(container.querySelectorAll(".tl-tbody .tl-tr")).toHaveLength(25);

    const kpi = screen.getByText("Lotes en inventario").closest(".reportes-kpi");
    expect(kpi).toHaveTextContent(String(TOTAL));
  });

  it("exportar pide al backend el reporte con los filtros aplicados, no la página visible", async () => {
    const user = userEvent.setup();
    renderVista();
    await screen.findByText(`Mostrando 1–25 de ${TOTAL}`);

    await user.click(screen.getByRole("button", { name: /Siguiente/ }));
    await user.click(screen.getByRole("button", { name: "Exportar a Excel" }));

    expect(exportarReporte).toHaveBeenCalledTimes(1);
    expect(exportarReporte).toHaveBeenCalledWith("inventario", {
      fraccion: "",
      estado: "",
      subestado: "",
    });
  });

  it("generar el reporte de nuevo vuelve a la página 1", async () => {
    const user = userEvent.setup();
    renderVista();
    await screen.findByText(`Mostrando 1–25 de ${TOTAL}`);

    await user.click(screen.getByRole("button", { name: /Siguiente/ }));
    await user.click(screen.getByRole("button", { name: /Siguiente/ }));
    expect(screen.getByText(`Mostrando 51–75 de ${TOTAL}`)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Generar reporte" }));

    expect(await screen.findByText(`Mostrando 1–25 de ${TOTAL}`)).toBeInTheDocument();
    expect(getInventario).toHaveBeenCalledTimes(2);
  });

  it("cambiar un filtro y generar vuelve a la página 1 con el total nuevo", async () => {
    const user = userEvent.setup();
    renderVista();
    await screen.findByText(`Mostrando 1–25 de ${TOTAL}`);
    await user.click(screen.getByRole("button", { name: /Siguiente/ }));

    vi.mocked(getInventario).mockImplementation(async () => respuestaInventario(40));
    await user.selectOptions(screen.getByLabelText("Estado comercial"), "DISPONIBLE");
    await user.click(screen.getByRole("button", { name: "Generar reporte" }));

    expect(await screen.findByText("Mostrando 1–25 de 40")).toBeInTheDocument();
    expect(getInventario).toHaveBeenLastCalledWith({
      fraccion: "",
      estado: "DISPONIBLE",
      subestado: "",
    });
  });
});
