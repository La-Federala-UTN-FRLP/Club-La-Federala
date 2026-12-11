// #399: al cerrar un formulario de pagos (por ejemplo, después de un 409 por concurrencia) la página
// vuelve a leer el contexto, para no seguir mostrando un plan o un saldo que ya cambiaron.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import VentaPagosPage from "./VentaPagosPage";
import { getPagosContextByVentaId } from "../lib/api/pagos";

vi.mock("../app/providers/AuthProvider", () => ({
  useAuth: () => ({ user: { id: 1, role: "ADMINISTRADOR" } }),
}));

// El formulario de planes se reemplaza por un doble que expone las props recibidas: acá interesa
// qué plan le pasa la página, no el armado del cronograma.
vi.mock("../components/Pagos/PlanCrearForm", () => ({
  default: ({ mode, reemplazoContext, onCancel }) => (
    <div data-testid={`plan-form-${mode}`} data-plan-id={reemplazoContext?.planId}>
      <button type="button" onClick={onCancel}>Cerrar plan</button>
    </div>
  ),
}));

vi.mock("../lib/api/pagos", () => ({
  getPagosContextByVentaId: vi.fn(),
  registrarPagoEnVenta: vi.fn(),
  aplicarRecargoEnVenta: vi.fn(),
  createPlanPagoInicial: vi.fn(),
  reemplazarPlanPago: vi.fn(),
}));

const cuota = (numeroCuota, saldo) => ({
  id: 70 + numeroCuota, planPagoId: 7, numeroCuota, tipoCuota: "CUOTA",
  fechaVencimiento: "2099-01-10T12:00:00.000Z", montoOriginal: 3000, montoRecargoManual: 0,
  montoTotalExigible: 3000, montoPagado: 3000 - saldo, saldoPendiente: saldo,
  estadoCuota: saldo === 3000 ? "PENDIENTE" : "PAGO_PARCIAL", estaVencida: false,
});

const contexto = {
  venta: { id: 1, numero: "V-1", monto: 9000, estado: "INICIADA", estadoCobro: "EN_CURSO", lote: null, comprador: null, compradores: [] },
  planVigente: {
    id: 7, nombre: "Plan", estadoPlan: "VIGENTE", tipoFinanciacion: "CUOTAS_FIJAS", moneda: "ARS", cantidadCuotas: 3,
    montoTotalPlanificado: 9000, montoFinanciado: 9000, montoAnticipo: 0, fechaInicio: "2030-01-01T00:00:00.000Z", version: 1,
  },
  cuotas: [cuota(1, 2000), cuota(2, 3000), cuota(3, 3000)],
  pagos: [{ id: 1, planPagoId: 7, monto: 1000, fechaPago: "2030-01-05T00:00:00.000Z", medioPago: "EFECTIVO", referenciaCuotaUi: "Cuota 1 · CUOTA" }],
  planesHistoricos: [],
  resumen: { montoTotalPlanificado: 9000, montoTotalPagado: 1000, saldoPendienteTotal: 8000, cantidadCuotas: 3, cuotasPagas: 0, cuotasPendientes: 3, cuotasVencidas: 0 },
  planificacion: { montoVenta: 9000, montoSenaReserva: 0, saldoAPlanificar: 9000 },
};

function renderPagina() {
  return render(
    <MemoryRouter initialEntries={["/ventas/1/pagos"]}>
      <Routes>
        <Route path="/ventas/:ventaId/pagos" element={<VentaPagosPage />} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  getPagosContextByVentaId.mockResolvedValue(contexto);
});

describe("VentaPagosPage — datos al día después de cerrar un formulario", () => {
  it("al cancelar el registro de un pago vuelve a leer el contexto de pagos", async () => {
    const user = userEvent.setup();
    renderPagina();
    await user.click(await screen.findByRole("button", { name: "Registrar pago" }));
    expect(getPagosContextByVentaId).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Cancelar" }));

    await waitFor(() => expect(getPagosContextByVentaId).toHaveBeenCalledTimes(2));
    expect(getPagosContextByVentaId).toHaveBeenLastCalledWith(1);
  });

  it("si la relectura falla, avisa que la vista puede estar desactualizada", async () => {
    const user = userEvent.setup();
    renderPagina();
    await user.click(await screen.findByRole("button", { name: "Registrar pago" }));
    getPagosContextByVentaId.mockRejectedValueOnce(new Error("sin red"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    await user.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "No se pudo actualizar la vista. Actualizá la página para ver los datos al día."
    );
  });

  it("el formulario de reemplazo recibe el plan vigente que se está viendo y al cerrarlo relee el contexto", async () => {
    const user = userEvent.setup();
    renderPagina();

    await user.click(await screen.findByRole("button", { name: /Reemplazar plan/ }));

    expect(screen.getByTestId("plan-form-reemplazo")).toHaveAttribute("data-plan-id", "7");
    await user.click(screen.getByRole("button", { name: "Cerrar plan" }));
    await waitFor(() => expect(getPagosContextByVentaId).toHaveBeenCalledTimes(2));
  });
});
