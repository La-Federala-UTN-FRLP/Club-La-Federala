// #430 (AI-071): la venta y el plan tienen cada uno su moneda. La pantalla de pagos muestra el monto de
// la venta en la moneda de la venta y el resumen, las cuotas, los pagos y los modales de cobro en la del
// plan vigente, con un indicador cuando difieren. La seña va en la moneda de la venta y no se suma.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import VentaPagosPage from "./VentaPagosPage";
import { getPagosContextByVentaId } from "../lib/api/pagos";

vi.mock("../app/providers/AuthProvider", () => ({
  useAuth: () => ({ user: { id: 1, role: "ADMINISTRADOR" } }),
}));

// Dobles que exponen la moneda que reciben los modales de cobro y el de alta del plan.
vi.mock("../components/Pagos/PagoRegistrarCard", () => ({
  default: ({ moneda }) => <div data-testid="pago-card" data-moneda={moneda} />,
}));
vi.mock("../components/Pagos/RecargoAplicarCard", () => ({
  default: ({ moneda }) => <div data-testid="recargo-card" data-moneda={moneda} />,
}));
vi.mock("../components/Pagos/PlanCrearForm", () => ({
  default: ({ mode, monedaVenta }) => <div data-testid={`plan-form-${mode ?? "crear"}`} data-moneda-venta={monedaVenta} />,
}));

vi.mock("../lib/api/pagos", () => ({
  getPagosContextByVentaId: vi.fn(),
  registrarPagoEnVenta: vi.fn(),
  aplicarRecargoEnVenta: vi.fn(),
  createPlanPagoInicial: vi.fn(),
  reemplazarPlanPago: vi.fn(),
  corregirMontoVenta: vi.fn(),
}));

const texto = (s) => String(s).replace(/\u00a0/g, " ");

const cuota = (numeroCuota, saldo) => ({
  id: 70 + numeroCuota, planPagoId: 7, numeroCuota, tipoCuota: "CUOTA",
  fechaVencimiento: "2099-01-10T12:00:00.000Z", montoOriginal: 6000000, montoRecargoManual: 0,
  montoTotalExigible: 6000000, montoPagado: 6000000 - saldo, saldoPendiente: saldo,
  estadoCuota: saldo === 6000000 ? "PENDIENTE" : "PAGO_PARCIAL", estaVencida: false,
});

const contexto = (monedaVenta, monedaPlan) => ({
  venta: {
    id: 1, numero: "CCLF-2026-20", monto: 100000, moneda: monedaVenta, estado: "INICIADA", estadoCobro: "EN_CURSO",
    lote: null, comprador: null, compradores: [],
  },
  planVigente: {
    id: 7, nombre: "Plan", estadoPlan: "VIGENTE", tipoFinanciacion: "CUOTAS_FIJAS", moneda: monedaPlan, cantidadCuotas: 2,
    montoTotalPlanificado: 12000000, montoFinanciado: 12000000, montoAnticipo: 0, fechaInicio: "2030-01-01T00:00:00.000Z", version: 1,
  },
  cuotas: [cuota(1, 5000000), cuota(2, 6000000)],
  pagos: [
    { id: 1, planPagoId: 7, monto: 1000000, fechaPago: "2030-01-05T00:00:00.000Z", medioPago: "EFECTIVO",
      referenciaCuotaUi: "Cuota 1 · CUOTA", cuotaHistorica: { planPagoId: 7 } },
    { id: "sena-reserva-3", monto: 1000, moneda: monedaVenta, fechaPago: "2029-12-01T00:00:00.000Z", medioPago: "OTRO",
      referenciaCuotaUi: "Seña — pago previo por reserva", esPagoPrevioReserva: true },
  ],
  planesHistoricos: [],
  resumen: { montoTotalPlanificado: 12000000, montoTotalPagado: 1000000, saldoPendienteTotal: 11000000, cantidadCuotas: 2, cuotasPagas: 0, cuotasPendientes: 2, cuotasVencidas: 0 },
  planificacion: {
    montoVenta: 100000, montoSenaReserva: 1000, saldoAPlanificar: 99000, saldoReemplazo: 11000000,
    pagosPlanVigente: 1000000, recargosPlanVigente: 0, requiereRevision: false, montoPlanInicial: 12000000,
    correccionMonto: { habilitada: false, motivoNoHabilitada: "El plan está en ARS y la venta en USD" },
  },
});

function renderPagina() {
  return render(
    <MemoryRouter initialEntries={["/ventas/1/pagos"]}>
      <Routes>
        <Route path="/ventas/:ventaId/pagos" element={<VentaPagosPage />} />
      </Routes>
    </MemoryRouter>
  );
}

const resumen = (etiqueta) => texto(screen.getByText(etiqueta).parentElement.querySelector(".vp-summary-value").textContent);

beforeEach(() => {
  vi.clearAllMocks();
});

describe("VentaPagosPage — venta en USD con plan en ARS (#430)", () => {
  beforeEach(async () => {
    getPagosContextByVentaId.mockResolvedValue(contexto("USD", "ARS"));
    renderPagina();
    await screen.findByText("Pagos — Venta CCLF-2026-20");
  });

  it("monto de la venta en USD e indicador de monedas distintas", () => {
    const monto = screen.getByText("Monto venta:").parentElement;
    expect(texto(monto.textContent)).toContain("US$ 100.000,00");
    expect(screen.getByTestId("indicador-monedas")).toHaveTextContent("Venta en USD · plan en ARS");
  });

  it("resumen del plan (planificado, pagado, saldo) en ARS", () => {
    expect(resumen("Monto planificado")).toBe("$ 12.000.000,00");
    expect(resumen("Monto pagado")).toBe("$ 1.000.000,00");
    expect(resumen("Saldo pendiente")).toBe("$ 11.000.000,00");
    expect(screen.getByTestId("nota-sena-otra-moneda")).toHaveTextContent(/La seña de la reserva \(US\$\s1\.000,00\) está en la moneda de la venta y no se suma/);
  });

  it("cuotas en ARS; historial: el pago en ARS y la seña en USD", () => {
    const tablas = screen.getAllByRole("table");
    expect(texto(within(tablas[0]).getAllByRole("row")[1].textContent)).toContain("$ 5.000.000,00");
    expect(texto(within(tablas[0]).getAllByRole("row")[1].textContent)).not.toContain("US$");
    const filasHistorial = within(tablas[1]).getAllByRole("row").slice(1).map((r) => texto(r.textContent));
    expect(filasHistorial.find((f) => f.includes("Cuota 1"))).toContain("$ 1.000.000,00");
    expect(filasHistorial.find((f) => f.includes("Cuota 1"))).not.toContain("US$");
    expect(filasHistorial.find((f) => f.includes("Seña"))).toContain("US$ 1.000,00");
  });

  it("el modal de registrar pago recibe la moneda del plan", () => {
    expect(screen.getByTestId("pago-card")).toHaveAttribute("data-moneda", "ARS");
  });
});

// AI-080 (#447): la seña puede estar en otra moneda que la venta, aunque el plan esté en la de la venta.
describe("VentaPagosPage — venta y plan en USD con la seña en ARS", () => {
  it("cada importe en su moneda, con el indicador y la nota de que la seña no se descuenta", async () => {
    const base = contexto("USD", "USD");
    getPagosContextByVentaId.mockResolvedValue({
      ...base,
      pagos: base.pagos.map((p) => (p.esPagoPrevioReserva ? { ...p, monto: 1500000, moneda: "ARS" } : p)),
      planificacion: { ...base.planificacion, montoSenaReserva: 1500000, monedaSenaReserva: "ARS", saldoAPlanificar: null },
    });
    renderPagina();
    await screen.findByText("Pagos — Venta CCLF-2026-20");
    expect(screen.getByTestId("indicador-monedas").textContent).toBe("Venta en USD · seña en ARS");
    expect(resumen("Monto pagado")).toBe("US$ 1.000.000,00");
    expect(texto(screen.getByTestId("nota-sena-otra-moneda").textContent)).toBe(
      "Los importes del resumen están en USD, la moneda del plan. La seña de la reserva ($ 1.500.000,00) está en otra moneda que la venta: no se suma ni se descuenta."
    );
    const filas = within(screen.getAllByRole("table")[1]).getAllByRole("row").map((r) => texto(r.textContent));
    expect(filas.find((f) => f.includes("Seña"))).toContain("$ 1.500.000,00");
    expect(filas.find((f) => f.includes("Seña"))).not.toContain("US$");
  });

  // Opción C (revisión del PR #459): corrección de USD 10.000 a 11.000 con un plan elegido de USD 9.600.
  it("la versión creada por la corrección muestra el importe registrado del plan, no monto − seña ni el monto nuevo", async () => {
    const base = contexto("USD", "USD");
    getPagosContextByVentaId.mockResolvedValue({
      ...base,
      venta: { ...base.venta, monto: 11000 },
      planVigente: {
        ...base.planVigente, id: 8, version: 2, origen: "CORRECCION_MONTO", motivo: "Monto mal cargado", cantidadCuotas: 1,
        montoTotalPlanificado: 9600, montoFinanciado: 9600,
      },
      cuotas: [{
        id: 81, planPagoId: 8, numeroCuota: 1, tipoCuota: "CUOTA", fechaVencimiento: "2099-01-10T12:00:00.000Z",
        montoOriginal: 9600, montoRecargoManual: 0, montoTotalExigible: 9600, montoPagado: 0, saldoPendiente: 9600,
        estadoCuota: "PENDIENTE", estaVencida: false,
      }],
      pagos: [{ id: "sena-reserva-3", monto: 1500000, moneda: "ARS", fechaPago: "2029-12-01T00:00:00.000Z", medioPago: "OTRO",
        referenciaCuotaUi: "Seña — pago previo por reserva", esPagoPrevioReserva: true }],
      correccionesMonto: [{
        id: 1, montoAnterior: 10000, montoNuevo: 11000, senaConsiderada: 0, moneda: "USD",
        versionAnterior: 1, versionNueva: 2, planAnteriorId: 7, planNuevoId: 8,
      }],
      resumen: { montoTotalPlanificado: 9600, montoTotalPagado: 0, saldoPendienteTotal: 9600, cantidadCuotas: 1, cuotasPagas: 0, cuotasPendientes: 1, cuotasVencidas: 0 },
      planificacion: {
        ...base.planificacion, montoVenta: 11000, montoSenaReserva: 1500000, monedaSenaReserva: "ARS", saldoAPlanificar: null,
        saldoReemplazo: 9600, pagosPlanVigente: 0, montoPlanInicial: 8600,
      },
    });
    renderPagina();
    await screen.findByText("Pagos — Venta CCLF-2026-20");

    const importePlan = texto(screen.getByText("Importe del plan").parentElement.querySelector(".vp-plan-field__value").textContent);
    expect(importePlan).toBe("US$ 9.600,00");
    expect(resumen("Monto planificado")).toBe("US$ 9.600,00");
    expect(resumen("Monto pagado")).toBe("US$ 0,00");
    expect(resumen("Saldo pendiente")).toBe("US$ 9.600,00");
    const detalle = texto(screen.getByTestId("plan-correccion-monto").textContent);
    expect(detalle).toContain("US$ 10.000,00 → US$ 11.000,00");
    expect(detalle).toContain("seña no descontada (otra moneda)");
    expect(detalle).toContain("v1 → v2");
  });
});

describe("VentaPagosPage — misma moneda", () => {
  it("sin indicador ni nota de la seña", async () => {
    getPagosContextByVentaId.mockResolvedValue(contexto("ARS", "ARS"));
    renderPagina();
    await screen.findByText("Pagos — Venta CCLF-2026-20");
    expect(screen.queryByTestId("indicador-monedas")).toBeNull();
    expect(screen.queryByTestId("nota-sena-otra-moneda")).toBeNull();
    expect(resumen("Monto planificado")).toBe("$ 12.000.000,00");
  });
});

describe("VentaPagosPage — sin plan", () => {
  it("el alta del plan recibe la moneda de la venta", async () => {
    getPagosContextByVentaId.mockResolvedValue({
      ...contexto("USD", "USD"), planVigente: null, cuotas: [], pagos: [],
      resumen: { montoTotalPlanificado: 100000, montoTotalPagado: 0, saldoPendienteTotal: 100000, cantidadCuotas: 0, cuotasPagas: 0, cuotasPendientes: 0, cuotasVencidas: 0 },
    });
    renderPagina();
    await screen.findByText("Pagos — Venta CCLF-2026-20");
    expect(screen.getByTestId("plan-form-crear")).toHaveAttribute("data-moneda-venta", "USD");
    expect(resumen("Saldo pendiente")).toBe("US$ 100.000,00");
  });
});
