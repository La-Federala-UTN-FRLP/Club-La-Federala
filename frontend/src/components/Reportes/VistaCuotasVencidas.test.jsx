// Bloque "Ventas en revisión" del reporte de cuotas vencidas (#436).
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { getCuotasVencidas } from "../../lib/api/reportes";
import VistaCuotasVencidas from "./VistaCuotasVencidas";

vi.mock("../../lib/api/reportes", () => ({ getCuotasVencidas: vi.fn(), exportarReporte: vi.fn() }));

vi.mock("./useCatalogoFracciones", () => ({
  default: () => ({ fracciones: [], errorFracciones: null, truncado: false, totalFracciones: 0 }),
}));

vi.mock("../../app/providers/ToastProvider", () => ({ useToast: () => ({ error: vi.fn() }) }));

const FILA = {
  cuotaId: 902, ventaId: 801, ventaNumero: "CCLF-2026-801", loteId: 501, loteNumero: 1, fraccion: 2,
  numeroCuota: 2, cantidadCuotas: 12, fechaVencimiento: "2026-11-23", diasAtraso: 1, tramo: "1-30",
  saldoPendiente: "1000.00", enlace: "/ventas/801/pagos",
};
const DOBLE = {
  ventaId: 807, ventaNumero: "CCLF-2026-807", loteId: 505, loteNumero: null, fraccion: 2,
  causa: "MULTIPLES_PLANES_VIGENTES", enlace: "/ruta-del-backend/807",
};
const CADENA = {
  ventaId: 808, ventaNumero: "CCLF-2026-808", loteId: 503, loteNumero: 4, fraccion: 1,
  causa: "CADENA_FINANCIACION_INCOMPLETA", enlace: "/ventas/808/pagos",
};

const respuesta = (cambios = {}) => ({
  corte: "2026-11-24", moneda: "USD", saldoVencido: "1000.00", cuotas: 1, ventas: 1,
  tramos: [
    { tramo: "1-30", cuotas: 1, saldo: "1000.00" },
    { tramo: "31-60", cuotas: 0, saldo: "0.00" },
    { tramo: "+60", cuotas: 0, saldo: "0.00" },
  ],
  filas: [FILA], ventasEnRevision: [], ...cambios,
});

async function generar(datos) {
  vi.mocked(getCuotasVencidas).mockResolvedValue(datos);
  render(
    <MemoryRouter>
      <VistaCuotasVencidas />
    </MemoryRouter>
  );
  await userEvent.click(screen.getByRole("button", { name: "Generar reporte" }));
  await screen.findByText("Cuotas vencidas en USD");
}

const bloque = () => screen.getByText("Ventas en revisión").closest("section");

describe("VistaCuotasVencidas: ventas en revisión", () => {
  beforeEach(() => vi.mocked(getCuotasVencidas).mockReset());

  it("muestra cuántas son, el lote, el motivo legible y el enlace del backend", async () => {
    await generar(respuesta({ ventasEnRevision: [DOBLE, CADENA] }));

    expect(screen.getByRole("alert")).toHaveTextContent(
      "2 ventas tienen la financiación en revisión y no están incluidas en el saldo vencido."
    );
    const b = within(bloque());
    expect(b.getByText("CCLF-2026-807")).toBeInTheDocument();
    expect(b.getByText("Sin número")).toBeInTheDocument();
    expect(b.getByText("Lote 1-4")).toBeInTheDocument();
    expect(b.getByText(/hay más de un plan de pago marcado como vigente/)).toBeInTheDocument();
    expect(b.getByText(/falta una versión en su historial/)).toBeInTheDocument();
    expect(b.getAllByRole("link", { name: "Ver pagos" }).map((l) => l.getAttribute("href"))).toEqual([
      "/ruta-del-backend/807",
      "/ventas/808/pagos",
    ]);
    // Va entre el resumen y la tabla de cuotas.
    const orden = (a, z) => a.compareDocumentPosition(z) & Node.DOCUMENT_POSITION_FOLLOWING;
    expect(orden(screen.getByText("Antigüedad de la deuda"), bloque())).toBeTruthy();
    expect(orden(bloque(), screen.getByText("Cuotas vencidas en USD"))).toBeTruthy();
  });

  it("se ve también sin filas: un saldo en cero no queda sin explicar", async () => {
    await generar(
      respuesta({ saldoVencido: "0.00", cuotas: 0, ventas: 0, filas: [], ventasEnRevision: [DOBLE] })
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "1 venta tiene la financiación en revisión y no está incluida en el saldo vencido."
    );
    expect(within(bloque()).getByText("CCLF-2026-807")).toBeInTheDocument();
    expect(screen.getByText("No hay registros para estos filtros")).toBeInTheDocument();
  });

  it.each([
    ["la lista vacía", respuesta()],
    ["sin el campo", respuesta({ ventasEnRevision: undefined })],
  ])("con %s no muestra nada", async (_caso, datos) => {
    await generar(datos);
    expect(screen.queryByText("Ventas en revisión")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("una causa desconocida muestra un texto genérico, no el código", async () => {
    await generar(respuesta({ ventasEnRevision: [{ ...DOBLE, causa: "CAUSA_NUEVA" }] }));
    expect(within(bloque()).getByText("la financiación requiere revisión")).toBeInTheDocument();
    expect(screen.queryByText(/CAUSA_NUEVA/)).not.toBeInTheDocument();
  });
});
