// #430 (AI-071): el plan inicial tiene moneda propia. El formulario propone la de la venta y permite
// elegir otra; en ese caso el total deja de estar atado a venta − seña y se avisa que no hay tipo de
// cambio. Monto y seña de la venta se muestran siempre en la moneda de la venta. En reemplazo y
// corrección la moneda es la del plan vigente y no se elige.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PlanCrearForm from "./PlanCrearForm";
import { createPlanPagoInicial } from "../../lib/api/pagos";

vi.mock("../../lib/api/pagos", () => ({
  createPlanPagoInicial: vi.fn(),
  reemplazarPlanPago: vi.fn(),
  corregirMontoVenta: vi.fn(),
}));

const texto = (s) => String(s).replace(/\u00a0/g, " ");

const renderAlta = (props = {}) =>
  render(
    <PlanCrearForm
      open
      ventaId={1}
      montoVentaBloqueado={100000}
      saldoAPlanificarBloqueado={99000}
      montoSenaReserva={1000}
      monedaResumen="USD"
      monedaVenta="USD"
      onSuccess={vi.fn()}
      onCancel={vi.fn()}
      {...props}
    />
  );

const selectorMoneda = () => within(screen.getByTestId("plan-moneda-selector")).getByRole("button");
const totalPlan = () => document.querySelector('input[name="montoTotalPlanificado"]');
const montoCuota1 = () => document.querySelector('input[name="cuotas.0.montoOriginal"]');

async function elegirMoneda(user, moneda) {
  await user.click(selectorMoneda());
  await user.click(within(screen.getByRole("listbox")).getByRole("option", { name: moneda }));
}

async function elegirTipo(user, nombre) {
  const tipo = screen.getAllByRole("button").find((b) => b.getAttribute("aria-haspopup") === "listbox" && /Seleccionar/.test(b.textContent));
  await user.click(tipo);
  await user.click(within(screen.getByRole("listbox")).getByRole("option", { name: nombre }));
}

beforeEach(() => {
  vi.clearAllMocks();
  // jsdom no implementa scrollIntoView; el formulario lo usa para mostrar el error del cronograma.
  Element.prototype.scrollIntoView = vi.fn();
});

describe("PlanCrearForm — moneda del plan inicial (#430)", () => {
  it("propone la moneda de la venta y el total queda bloqueado en venta − seña", () => {
    renderAlta();
    expect(selectorMoneda()).toHaveTextContent("USD");
    expect(totalPlan().value).toBe("99000.00");
    expect(totalPlan().readOnly).toBe(true);
    expect(screen.queryByTestId("aviso-moneda-plan")).toBeNull();
    expect(texto(screen.getByTestId("plan-saldo-a-planificar").textContent)).toBe("US$ 99.000,00");
  });

  it("al elegir otra moneda: aviso, total editable y vacío, saldo 'No aplica'; monto y seña siguen en la de la venta", async () => {
    const user = userEvent.setup();
    renderAlta();
    await elegirMoneda(user, "ARS");

    expect(screen.getByTestId("aviso-moneda-plan")).toHaveTextContent(
      "El plan está en ARS y la venta en USD. No hay tipo de cambio: el total del plan no se controla contra el monto de la venta."
    );
    expect(totalPlan().value).toBe("");
    expect(totalPlan().readOnly).toBe(false);
    expect(screen.getByTestId("plan-saldo-a-planificar")).toHaveTextContent("No aplica (otra moneda)");
    expect(texto(screen.getByTestId("plan-monto-venta").textContent)).toBe("US$ 100.000,00");
    expect(texto(screen.getByTestId("plan-sena-venta").textContent)).toBe("US$ 1.000,00");
  });

  it("volver a la moneda de la venta restablece el total bloqueado y quita el aviso", async () => {
    const user = userEvent.setup();
    renderAlta();
    await elegirMoneda(user, "ARS");
    await elegirMoneda(user, "USD");
    expect(totalPlan().value).toBe("99000.00");
    expect(totalPlan().readOnly).toBe(true);
    expect(screen.queryByTestId("aviso-moneda-plan")).toBeNull();
  });

  it("cambiar la moneda descarta las cuotas generadas (no se reinterpretan los números)", async () => {
    const user = userEvent.setup();
    renderAlta();
    await elegirTipo(user, "Contado");
    await user.click(screen.getByRole("button", { name: "Generar cronograma" }));
    expect(montoCuota1().value).toBe("99000.00");
    await elegirMoneda(user, "ARS");
    expect(montoCuota1().value).toBe("");
  });

  it("crea el plan en otra moneda con el total cargado, sin compararlo con la venta", async () => {
    const user = userEvent.setup();
    createPlanPagoInicial.mockResolvedValue({ success: true });
    renderAlta();
    await user.type(screen.getByPlaceholderText("Ej: Plan estándar"), "Plan en pesos");
    await elegirMoneda(user, "ARS");
    await user.type(totalPlan(), "12000000");
    await elegirTipo(user, "Contado");
    await user.click(screen.getByRole("button", { name: "Generar cronograma" }));
    await user.click(screen.getByRole("button", { name: "Crear plan" }));

    expect(createPlanPagoInicial).toHaveBeenCalledTimes(1);
    const payload = createPlanPagoInicial.mock.calls[0][1];
    expect([payload.moneda, payload.montoTotalPlanificado, payload.cuotas.map((c) => c.montoOriginal)]).toEqual(["ARS", 12000000, [12000000]]);
  });

  it("reemplazo: la moneda es la del plan vigente, de solo lectura", () => {
    render(
      <PlanCrearForm
        open ventaId={1} mode="reemplazo" monedaVenta="USD"
        reemplazoContext={{ planId: 7, nombrePlanActual: "Plan", version: 1, tipoFinanciacion: "CUOTAS_FIJAS", moneda: "ARS", saldoPendienteReal: 5000 }}
        onSuccess={vi.fn()} onCancel={vi.fn()}
      />
    );
    expect(screen.queryByTestId("plan-moneda-selector")).toBeNull();
    expect(screen.getByTitle("Moneda del plan vigente")).toHaveTextContent("ARS");
  });

  // AI-080 (#447): la seña tiene moneda propia. Si no es la de la venta, no se descuenta.
  describe("seña en otra moneda que la venta", () => {
    const AVISO =
      "La seña está en ARS y la venta en USD. No hay tipo de cambio: la seña no se descuenta y el total del plan no se controla contra el monto de la venta.";
    const senaEnArs = { montoSenaReserva: 1500000, monedaSenaReserva: "ARS", saldoAPlanificarBloqueado: null };

    it("plan en la moneda de la venta: aviso, total editable y vacío, saldo 'No aplica' y la seña en su moneda", () => {
      renderAlta(senaEnArs);
      expect(selectorMoneda()).toHaveTextContent("USD");
      expect(screen.getByTestId("aviso-moneda-plan").textContent).toBe(AVISO);
      expect([totalPlan().value, totalPlan().readOnly]).toEqual(["", false]);
      expect(screen.getByTestId("plan-saldo-a-planificar")).toHaveTextContent("No aplica (seña en otra moneda)");
      expect(texto(screen.getByTestId("plan-monto-venta").textContent)).toBe("US$ 100.000,00");
      expect(texto(screen.getByTestId("plan-sena-venta").textContent)).toBe("$ 1.500.000,00");
    });

    it("crea el plan con el total cargado, sin compararlo con la venta", async () => {
      const user = userEvent.setup();
      createPlanPagoInicial.mockResolvedValue({ success: true });
      renderAlta(senaEnArs);
      await user.type(screen.getByPlaceholderText("Ej: Plan estándar"), "Plan");
      await user.type(totalPlan(), "98500");
      await elegirTipo(user, "Contado");
      await user.click(screen.getByRole("button", { name: "Generar cronograma" }));
      await user.click(screen.getByRole("button", { name: "Crear plan" }));
      const payload = createPlanPagoInicial.mock.calls[0][1];
      expect([payload.moneda, payload.montoTotalPlanificado, payload.cuotas.map((c) => c.montoOriginal)]).toEqual(["USD", 98500, [98500]]);
    });

    it("cambiar la moneda del plan no restablece el control; con el plan en otra moneda se muestran los dos motivos", async () => {
      const user = userEvent.setup();
      renderAlta(senaEnArs);
      await elegirMoneda(user, "ARS");
      expect(screen.getByTestId("aviso-moneda-plan")).toHaveTextContent(/El plan está en ARS y la venta en USD.*La seña está en ARS y la venta en USD/);
      await elegirMoneda(user, "USD");
      expect([totalPlan().value, totalPlan().readOnly]).toEqual(["", false]);
      expect(screen.getByTestId("aviso-moneda-plan").textContent).toBe(AVISO);
    });

    it("sin seña la moneda no importa: el total sigue bloqueado en el monto", () => {
      renderAlta({ montoSenaReserva: 0, monedaSenaReserva: "ARS", saldoAPlanificarBloqueado: 100000 });
      expect([totalPlan().value, totalPlan().readOnly]).toEqual(["100000.00", true]);
      expect(screen.queryByTestId("aviso-moneda-plan")).toBeNull();
    });
  });

  it("los rótulos del modal no se recortan: el modal usa la clase que permite dos líneas", () => {
    renderAlta();
    expect(document.querySelector(".cclf-card.vp-plan-form-card")).not.toBeNull();
    expect(screen.getByText("Saldo a planificar")).toBeInTheDocument();
  });
});
