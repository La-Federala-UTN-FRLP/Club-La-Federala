// R-14 (AI-063): el formulario de reemplazo se usa también para corregir un plan sin pagos. Se prueba
// el componente real: qué ve el operador y qué envía al backend.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PlanCrearForm from "./PlanCrearForm";
import { reemplazarPlanPago } from "../../lib/api/pagos";

vi.mock("../../lib/api/pagos", () => ({
  createPlanPagoInicial: vi.fn(),
  reemplazarPlanPago: vi.fn(),
}));

const contextoBase = {
  planId: 7,
  nombrePlanActual: "Plan inicial",
  version: 1,
  tipoFinanciacion: "CUOTAS_FIJAS",
  moneda: "ARS",
  saldoPendienteReal: 9300,
  pagosRegistrados: 0,
  recargosIncluidos: 300,
};

function renderForm(reemplazoContext, onSuccess = vi.fn()) {
  render(
    <PlanCrearForm open ventaId={1} mode="reemplazo" reemplazoContext={reemplazoContext} onSuccess={onSuccess} onCancel={vi.fn()} />
  );
  return { onSuccess };
}

/** Completa nombre y tipo Contado y genera el cronograma (una cuota por el saldo). */
async function armarCronogramaContado(user) {
  await user.type(screen.getByPlaceholderText("Ej: Plan estándar"), "Plan corregido");
  const [tipo] = screen.getAllByRole("button", { expanded: false }).filter((b) => b.getAttribute("aria-haspopup") === "listbox");
  await user.click(tipo);
  await user.click(within(screen.getByRole("listbox")).getByRole("option", { name: "Contado" }));
  await user.click(screen.getByRole("button", { name: "Generar cronograma" }));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PlanCrearForm — corrección de un plan sin pagos", () => {
  it("muestra la versión, el saldo con los recargos incluidos y que el plan anterior queda como historial", () => {
    renderForm({ ...contextoBase, esCorreccion: true });

    expect(screen.getByRole("heading", { name: "Corregir plan de pago" })).toBeInTheDocument();
    expect(screen.getByText("Plan que se corrige")).toBeInTheDocument();
    expect(screen.getByText("Versión actual").nextSibling).toHaveTextContent("1");
    expect(screen.getByText("Saldo pendiente real (base del nuevo plan)").nextSibling).toHaveTextContent(/9\.300/);
    expect(screen.getByText("Recargos incluidos en el saldo").nextSibling).toHaveTextContent(/300/);
    expect(screen.getByText("Pagos ya registrados (no se refinancian)").nextSibling).toHaveTextContent(/0/);
    expect(screen.getByText(/pasará a estado histórico \(reemplazado\) con sus cuotas, vencimientos, recargos y\s+pagos/))
      .toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Corregir plan" })).toBeInTheDocument();
  });

  it("envía el plan vigente que se ve y el cronograma por el saldo, sin un monto que el servidor recalcula", async () => {
    const user = userEvent.setup();
    reemplazarPlanPago.mockResolvedValue({ success: true });
    const { onSuccess } = renderForm({ ...contextoBase, esCorreccion: true });

    await armarCronogramaContado(user);
    await user.type(screen.getByLabelText("Motivo *"), "  Vencimientos mal cargados  ");
    await user.click(screen.getByRole("button", { name: "Corregir plan" }));

    expect(reemplazarPlanPago).toHaveBeenCalledTimes(1);
    const [ventaId, payload] = reemplazarPlanPago.mock.calls[0];
    expect(ventaId).toBe(1);
    expect(payload).toMatchObject({
      planVigenteEsperadoId: 7, nombre: "Plan corregido", tipoFinanciacion: "CONTADO", cantidadCuotas: 1,
      origen: "CORRECCION", motivo: "Vencimientos mal cargados",
    });
    expect(payload.cuotas).toEqual([expect.objectContaining({ numeroCuota: 1, montoOriginal: 9300 })]);
    expect(payload).not.toHaveProperty("montoTotalPlanificado");
    expect(onSuccess).toHaveBeenCalled();
  });

  it("si la financiación requiere revisión, muestra el conflicto del servidor y no confirma", async () => {
    const user = userEvent.setup();
    const error = Object.assign(
      new Error("La financiación de esta venta requiere revisión: el plan inicial no coincide con el monto de la venta menos la seña de la reserva, así que no se puede determinar con seguridad el saldo a refinanciar. No se hicieron cambios."),
      { statusCode: 409 },
    );
    reemplazarPlanPago.mockRejectedValue(error);
    const { onSuccess } = renderForm({ ...contextoBase, esCorreccion: true });

    await armarCronogramaContado(user);
    await user.type(screen.getByLabelText("Motivo *"), "Corrección");
    await user.click(screen.getByRole("button", { name: "Corregir plan" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/requiere revisión.*No se hicieron cambios\.$/);
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it("con pagos registrados en la venta se presenta como reemplazo, no como corrección", () => {
    renderForm({ ...contextoBase, esCorreccion: false, pagosRegistrados: 3000, recargosIncluidos: 0, saldoPendienteReal: 6000 });

    expect(screen.getByRole("heading", { name: "Reemplazar plan de pago" })).toBeInTheDocument();
    expect(screen.getByText("Pagos ya registrados (no se refinancian)").nextSibling).toHaveTextContent(/3\.000/);
    expect(screen.getByRole("button", { name: "Reemplazar plan" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Corregir plan" })).not.toBeInTheDocument();
  });
});

// AI-063 (M1): cada versión nueva registra su origen y un motivo.
describe("PlanCrearForm — origen y motivo de la nueva versión", () => {
  it("sin motivo no envía nada y explica que es obligatorio", async () => {
    const user = userEvent.setup();
    renderForm({ ...contextoBase, esCorreccion: true });

    await armarCronogramaContado(user);
    await user.type(screen.getByLabelText("Motivo *"), "   ");
    await user.click(screen.getByRole("button", { name: "Corregir plan" }));

    expect(await screen.findByText(/El motivo es obligatorio/)).toBeInTheDocument();
    expect(reemplazarPlanPago).not.toHaveBeenCalled();
  });

  it("sin pagos el operador elige entre corrección y refinanciación", async () => {
    const user = userEvent.setup();
    reemplazarPlanPago.mockResolvedValue({ success: true });
    renderForm({ ...contextoBase, esCorreccion: true, origenesReemplazo: ["CORRECCION", "REFINANCIACION"] });

    expect(screen.getByRole("radio", { name: /Corrección del plan/ })).toBeChecked();
    await user.click(screen.getByRole("radio", { name: /Refinanciación/ }));
    await armarCronogramaContado(user);
    await user.type(screen.getByLabelText("Motivo *"), "Nuevo acuerdo de pago");
    await user.click(screen.getByRole("button", { name: "Corregir plan" }));

    expect(reemplazarPlanPago.mock.calls[0][1]).toMatchObject({ origen: "REFINANCIACION", motivo: "Nuevo acuerdo de pago" });
  });

  it("con pagos solo ofrece refinanciación", () => {
    renderForm({ ...contextoBase, esCorreccion: false, pagosRegistrados: 3000, origenesReemplazo: ["REFINANCIACION"] });

    expect(screen.getAllByRole("radio")).toHaveLength(1);
    expect(screen.getByRole("radio", { name: /Refinanciación/ })).toBeChecked();
    expect(screen.queryByRole("radio", { name: /Corrección del plan/ })).not.toBeInTheDocument();
  });

  it("si el servidor rechaza la corrección porque hay pagos, lo explica y no confirma", async () => {
    const user = userEvent.setup();
    const msg =
      'La venta tiene pagos registrados: la nueva versión del plan es una refinanciación del saldo, no una corrección. Elegí "Refinanciación" e indicá el motivo. No se hicieron cambios.';
    reemplazarPlanPago.mockRejectedValue(Object.assign(new Error(msg), { statusCode: 409 }));
    const { onSuccess } = renderForm({ ...contextoBase, esCorreccion: true });

    await armarCronogramaContado(user);
    await user.type(screen.getByLabelText("Motivo *"), "Corrección");
    await user.click(screen.getByRole("button", { name: "Corregir plan" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/Elegí "Refinanciación"/);
    expect(reemplazarPlanPago).toHaveBeenCalledTimes(1);
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
