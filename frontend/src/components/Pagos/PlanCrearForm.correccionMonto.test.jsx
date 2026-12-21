// AI-063 (M2): corrección del monto de una venta INICIADA sin pagos ni recargos. Se prueba el
// componente real: qué ve el operador, qué envía y cómo responde a los rechazos del servidor.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PlanCrearForm, { TEXTO_CORRECCION_MONTO } from "./PlanCrearForm";
import { corregirMontoVenta } from "../../lib/api/pagos";

vi.mock("../../lib/api/pagos", () => ({
  createPlanPagoInicial: vi.fn(),
  reemplazarPlanPago: vi.fn(),
  corregirMontoVenta: vi.fn(),
}));

const contexto = {
  planId: 7,
  nombrePlanActual: "Plan inicial",
  version: 1,
  tipoFinanciacion: "CUOTAS_FIJAS",
  cantidadCuotas: 3,
  moneda: "ARS",
  montoActual: 10000,
  sena: 1000,
};

function renderForm(ctx = contexto) {
  const onSuccess = vi.fn();
  render(
    <PlanCrearForm open ventaId={1} mode="correccionMonto" correccionMontoContext={ctx} onSuccess={onSuccess} onCancel={vi.fn()} />
  );
  return { onSuccess };
}

/** Monto nuevo, motivo, nombre y tipo Contado; genera el cronograma por el capital corregido. */
async function completar(user, { monto = "11000", motivo = "Se cargó mal el precio" } = {}) {
  await user.type(screen.getByLabelText("Monto nuevo *"), monto);
  await user.type(screen.getByLabelText("Motivo *"), motivo);
  await user.type(screen.getByPlaceholderText("Ej: Plan estándar"), "Plan corregido");
  const [tipo] = screen.getAllByRole("button", { expanded: false }).filter((b) => b.getAttribute("aria-haspopup") === "listbox");
  await user.click(tipo);
  await user.click(within(screen.getByRole("listbox")).getByRole("option", { name: "Contado" }));
  await user.click(screen.getByRole("button", { name: "Generar cronograma" }));
}

beforeEach(() => {
  vi.clearAllMocks();
  // jsdom no implementa scrollIntoView; el formulario lo usa para mostrar el error del cronograma.
  Element.prototype.scrollIntoView = vi.fn();
});

// AI-080, opción C (revisión del PR #459): con la seña en otra moneda el operador indica el importe del
// plan nuevo. Reemplaza la prueba que fijaba el plan por el monto nuevo completo.
describe("PlanCrearForm — corrección del monto con la seña en otra moneda", () => {
  const ctxOtraMoneda = { ...contexto, moneda: "USD", sena: 0, senaSinDescontar: { monto: 1500000, moneda: "ARS" }, capitalActual: 8600 };
  const total = () => document.querySelector('input[name="montoTotalPlanificado"]');

  /** Monto nuevo, motivo, nombre, Contado e importe; genera el cronograma por ese importe. */
  async function completarManual(user, importe) {
    await user.type(screen.getByLabelText("Monto nuevo *"), "11000");
    await user.type(screen.getByLabelText("Motivo *"), "Se cargó mal el precio");
    await user.type(screen.getByPlaceholderText("Ej: Plan estándar"), "Plan corregido");
    const [tipo] = screen.getAllByRole("button", { expanded: false }).filter((b) => b.getAttribute("aria-haspopup") === "listbox");
    await user.click(tipo);
    await user.click(within(screen.getByRole("listbox")).getByRole("option", { name: "Contado" }));
    if (importe != null) await user.type(total(), importe);
    await user.click(screen.getByRole("button", { name: "Generar cronograma" }));
  }

  it("muestra la venta, la seña en su moneda, el plan vigente y pide el importe: el monto nuevo no lo fija", async () => {
    const user = userEvent.setup();
    renderForm(ctxOtraMoneda);

    expect(screen.getByTestId("aviso-importe-manual")).toHaveTextContent("La seña está en ARS y la venta en USD");
    expect(screen.getByTestId("correccion-sena").textContent.replace(/\u00a0/g, " ")).toBe("$ 1.500.000,00 (no se descuenta)");
    expect(screen.getByTestId("correccion-capital-anterior")).toHaveTextContent(/8\.600/);
    await user.type(screen.getByLabelText("Monto nuevo *"), "11000");
    // Ni el monto completo ni la diferencia del plan anterior (11.000 − 1.400): queda vacío y editable.
    expect(total().value).toBe("");
    expect(total()).not.toHaveAttribute("readonly");
    expect(screen.getByText("Importe del nuevo plan *")).toBeInTheDocument();
  });

  it("envía el importe elegido y el cronograma por ese importe; el saldo pendiente es el mismo importe", async () => {
    const user = userEvent.setup();
    corregirMontoVenta.mockResolvedValue({ success: true });
    const { onSuccess } = renderForm(ctxOtraMoneda);
    await completarManual(user, "9600");

    expect(screen.getByTestId("correccion-capital-nuevo")).toHaveTextContent(/9\.600/);
    expect(screen.getByTestId("correccion-saldo-nuevo")).toHaveTextContent(/9\.600/);
    await user.click(screen.getByRole("button", { name: "Corregir monto" }));

    const [, payload] = corregirMontoVenta.mock.calls[0];
    expect(payload).toMatchObject({ montoEsperado: 10000, montoNuevo: 11000, planVigenteEsperadoId: 7, montoTotalPlanificado: 9600 });
    expect(payload.cuotas).toEqual([expect.objectContaining({ montoOriginal: 9600 })]);
    expect(onSuccess).toHaveBeenCalled();
  });

  it("importe mayor que el monto nuevo: no envía nada y lo explica", async () => {
    const user = userEvent.setup();
    renderForm(ctxOtraMoneda);
    await completarManual(user, "11000.01");
    await user.click(screen.getByRole("button", { name: "Corregir monto" }));

    expect(await screen.findByText("El importe del nuevo plan no puede superar el monto nuevo de la venta")).toBeInTheDocument();
    expect(corregirMontoVenta).not.toHaveBeenCalled();
  });

  // El campo es el mismo input numérico con paso 0,01 del alta: el navegador no deja enviar más de dos
  // decimales. La validación propia y la del servidor quedan como respaldo.
  it("importe con más de dos decimales: el campo es inválido y no envía nada", async () => {
    const user = userEvent.setup();
    renderForm(ctxOtraMoneda);
    await completarManual(user, "9600.555");
    await user.click(screen.getByRole("button", { name: "Corregir monto" }));

    expect(total().checkValidity()).toBe(false);
    expect(corregirMontoVenta).not.toHaveBeenCalled();
  });

  it("sin importe no genera el cronograma ni envía nada", async () => {
    const user = userEvent.setup();
    renderForm(ctxOtraMoneda);
    await completarManual(user, null);
    await user.click(screen.getByRole("button", { name: "Corregir monto" }));

    expect(corregirMontoVenta).not.toHaveBeenCalled();
    expect(document.querySelector('input[name="cuotas.0.montoOriginal"]')?.value ?? "").toBe("");
  });
});

describe("PlanCrearForm — corrección del monto de la venta", () => {
  it("muestra el monto anterior, la seña, el capital anterior, el plan vigente y el aviso de historial", () => {
    renderForm();

    expect(screen.getByRole("heading", { name: "Corregir monto de la venta" })).toBeInTheDocument();
    expect(screen.getAllByText(TEXTO_CORRECCION_MONTO, { exact: false }).length).toBeGreaterThan(0);
    expect(TEXTO_CORRECCION_MONTO).toBe(
      "El monto de venta será corregido y se generará una nueva versión del plan. El plan anterior y sus condiciones permanecerán disponibles en el historial."
    );
    expect(screen.getByTestId("correccion-monto-anterior")).toHaveTextContent(/10\.000/);
    expect(screen.getByText("Seña (reserva)").nextSibling).toHaveTextContent(/1\.000/);
    expect(screen.getByTestId("correccion-capital-anterior")).toHaveTextContent(/9\.000/);
    expect(screen.getByText(/Plan inicial · v1 · 3 cuota\(s\) · ARS/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Corregir monto" })).toBeInTheDocument();
  });

  it("envía el monto y el plan que el operador veía, el monto nuevo, el motivo y el cronograma por el capital nuevo", async () => {
    const user = userEvent.setup();
    corregirMontoVenta.mockResolvedValue({ success: true });
    const { onSuccess } = renderForm();

    await completar(user);
    expect(screen.getByTestId("correccion-capital-nuevo")).toHaveTextContent(/10\.000/);
    await user.click(screen.getByRole("button", { name: "Corregir monto" }));

    expect(corregirMontoVenta).toHaveBeenCalledTimes(1);
    const [ventaId, payload] = corregirMontoVenta.mock.calls[0];
    expect(ventaId).toBe(1);
    expect(payload).toMatchObject({
      montoEsperado: 10000, planVigenteEsperadoId: 7, montoNuevo: 11000, motivo: "Se cargó mal el precio",
      tipoFinanciacion: "CONTADO", cantidadCuotas: 1,
    });
    expect(payload.cuotas).toEqual([expect.objectContaining({ numeroCuota: 1, montoOriginal: 10000 })]);
    expect(payload).not.toHaveProperty("origen");
    expect(payload).not.toHaveProperty("montoTotalPlanificado");
    expect(onSuccess).toHaveBeenCalled();
  });

  it.each([
    ["igual al actual", "10000", "El monto nuevo es igual al actual"],
    ["no supera la seña", "1000", "El monto nuevo debe ser mayor que la seña de la reserva"],
    ["con más de dos decimales", "11000.555", "El monto admite hasta dos decimales"],
  ])("monto nuevo %s: no envía nada y lo explica", async (_caso, monto, mensaje) => {
    const user = userEvent.setup();
    renderForm();

    await user.type(screen.getByLabelText("Monto nuevo *"), monto);
    await user.type(screen.getByLabelText("Motivo *"), "Motivo");
    await user.click(screen.getByRole("button", { name: "Corregir monto" }));

    expect(await screen.findByText(mensaje)).toBeInTheDocument();
    expect(corregirMontoVenta).not.toHaveBeenCalled();
  });

  it("sin motivo no envía nada", async () => {
    const user = userEvent.setup();
    renderForm();

    await completar(user, { motivo: "  " });
    await user.click(screen.getByRole("button", { name: "Corregir monto" }));

    expect(await screen.findByText(/El motivo es obligatorio/)).toBeInTheDocument();
    expect(corregirMontoVenta).not.toHaveBeenCalled();
  });

  it("si otra operación cambió el monto o el plan, lo explica, no confirma y no reintenta con otros datos", async () => {
    const user = userEvent.setup();
    corregirMontoVenta.mockRejectedValue(Object.assign(
      new Error("El monto de la venta o su plan vigente cambiaron mientras se preparaba la corrección. Actualizá la página y revisá los datos antes de volver a intentarlo. No se hicieron cambios."),
      { statusCode: 409 },
    ));
    const { onSuccess } = renderForm();

    await completar(user);
    await user.click(screen.getByRole("button", { name: "Corregir monto" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/Otra operación cambió el monto de la venta o su plan vigente/);
    expect(corregirMontoVenta).toHaveBeenCalledTimes(1);
    expect(corregirMontoVenta.mock.calls[0][1]).toMatchObject({ montoEsperado: 10000, planVigenteEsperadoId: 7 });
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("si el servidor la rechaza porque ya hay pagos, muestra su motivo y no confirma", async () => {
    const user = userEvent.setup();
    const msg = "La venta tiene pagos registrados: su monto ya no se puede corregir. No se hicieron cambios.";
    corregirMontoVenta.mockRejectedValue(Object.assign(new Error(msg), { statusCode: 409 }));
    const { onSuccess } = renderForm();

    await completar(user);
    await user.click(screen.getByRole("button", { name: "Corregir monto" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(msg);
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
