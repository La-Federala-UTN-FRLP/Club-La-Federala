// #401 (AI-064): el formulario real arma cronogramas que cuadran al centavo y, si el reparto automático
// no cuadra, distingue el capital insuficiente del límite del generador, sin cargar un cronograma inválido.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import PlanCrearForm from "./PlanCrearForm";
import { reemplazarPlanPago } from "../../lib/api/pagos";

vi.mock("../../lib/api/pagos", () => ({
  createPlanPagoInicial: vi.fn(),
  reemplazarPlanPago: vi.fn(),
}));

const contexto = (saldoPendienteReal) => ({
  planId: 7, nombrePlanActual: "Plan inicial", version: 1, tipoFinanciacion: "CUOTAS_FIJAS", moneda: "ARS",
  saldoPendienteReal, pagosRegistrados: 1000, recargosIncluidos: 0,
});

async function generarCuotasFijas(user, saldo, cantidad) {
  render(<PlanCrearForm open ventaId={1} mode="reemplazo" reemplazoContext={contexto(saldo)} onSuccess={vi.fn()} onCancel={vi.fn()} />);
  await user.type(screen.getByPlaceholderText("Ej: Plan estándar"), "Refinanciación");
  const [tipo] = screen.getAllByRole("button", { expanded: false }).filter((b) => b.getAttribute("aria-haspopup") === "listbox");
  await user.click(tipo);
  await user.click(within(screen.getByRole("listbox")).getByRole("option", { name: "Cuotas fijas" }));
  await user.type(screen.getByPlaceholderText("Ej: 12"), String(cantidad));
  await user.click(screen.getByRole("button", { name: "Generar cronograma" }));
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe("PlanCrearForm — reparto de cuotas al centavo", () => {
  it("1.000 en 7 cuotas: envía cuotas que suman exactamente el saldo, con el redondeo en la última", async () => {
    const user = userEvent.setup();
    reemplazarPlanPago.mockResolvedValue({ success: true });
    await generarCuotasFijas(user, 1000, 7);
    await user.type(screen.getByLabelText("Motivo *"), "Cambio de condiciones");
    await user.click(screen.getByRole("button", { name: "Reemplazar plan" }));

    expect(reemplazarPlanPago).toHaveBeenCalledTimes(1);
    const montos = reemplazarPlanPago.mock.calls[0][1].cuotas.map((c) => c.montoOriginal);
    expect(montos).toEqual([142.86, 142.86, 142.86, 142.86, 142.86, 142.86, 142.84]);
  });

  it("0,10 en 6 cuotas: el reparto es posible, pero el automático falla; lo indica y no carga el cronograma", async () => {
    const user = userEvent.setup();
    await generarCuotasFijas(user, 0.1, 6);

    expect(screen.getByText("No se pudo generar una distribución automática válida. Indicá menos cuotas o ajustá los importes si el tipo de plan lo permite.")).toBeInTheDocument();
    expect(screen.queryByText(/no alcanza para asignar/)).not.toBeInTheDocument();
    expect(screen.queryAllByDisplayValue("0.02")).toHaveLength(0);
    expect(reemplazarPlanPago).not.toHaveBeenCalled();
  });

  it("0,05 en 6 cuotas: el capital no alcanza para un centavo por cuota; lo indica y no carga el cronograma", async () => {
    const user = userEvent.setup();
    await generarCuotasFijas(user, 0.05, 6);

    expect(screen.getByText(/^\$\s?0,05 no alcanza para asignar al menos un centavo a cada una de las 6 cuotas\. Indicá menos cuotas\.$/)).toBeInTheDocument();
    expect(screen.queryByText(/distribución automática/)).not.toBeInTheDocument();
    expect(reemplazarPlanPago).not.toHaveBeenCalled();
  });
});
