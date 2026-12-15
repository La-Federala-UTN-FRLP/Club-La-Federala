// #399: al cerrar un formulario de pagos (por ejemplo, después de un 409 por concurrencia) la página
// vuelve a leer el contexto, para no seguir mostrando un plan o un saldo que ya cambiaron.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import VentaPagosPage, { TEXTO_NO_DETERMINABLE, TEXTO_OPERACION_HISTORICA } from "./VentaPagosPage";
import { getPagosContextByVentaId } from "../lib/api/pagos";

vi.mock("../app/providers/AuthProvider", () => ({
  useAuth: () => ({ user: { id: 1, role: "ADMINISTRADOR" } }),
}));

// El formulario de planes se reemplaza por un doble que expone las props recibidas: acá interesa
// qué plan le pasa la página, no el armado del cronograma.
vi.mock("../components/Pagos/PlanCrearForm", () => ({
  default: ({ mode, reemplazoContext, correccionMontoContext, onCancel }) => (
    <div
      data-testid={`plan-form-${mode}`}
      data-plan-id={reemplazoContext?.planId ?? correccionMontoContext?.planId}
      data-monto-actual={correccionMontoContext?.montoActual}
      data-sena={correccionMontoContext?.sena}
      data-origenes={reemplazoContext?.origenesReemplazo?.join(",")}
      data-saldo={reemplazoContext?.saldoPendienteReal}
      data-correccion={String(Boolean(reemplazoContext?.esCorreccion))}
      data-pagos={reemplazoContext?.pagosRegistrados}
      data-recargos={reemplazoContext?.recargosIncluidos}
    >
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
  corregirMontoVenta: vi.fn(),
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
  planificacion: {
    montoVenta: 9000, montoSenaReserva: 0, saldoAPlanificar: 9000, saldoReemplazo: 8000,
    pagosPlanVigente: 1000, recargosPlanVigente: 0, requiereRevision: false, montoPlanInicial: 9000,
  },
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

// AI-063: el reemplazo se arma sobre el saldo que valida el servidor (planificacion.saldoReemplazo) y
// se bloquea cuando el servidor informa que la base de la financiación requiere revisión.
describe("VentaPagosPage — corrección y reemplazo del plan", () => {
  /** Plan inicial cargado sobre el monto total (10.000) con una seña de 1.000 aparte y 2.000 pagados. */
  const planHeredadoConSena = {
    ...contexto,
    venta: { ...contexto.venta, monto: 10000 },
    planVigente: { ...contexto.planVigente, montoTotalPlanificado: 10000, montoFinanciado: 10000 },
    resumen: { ...contexto.resumen, montoTotalPlanificado: 10000, montoTotalPagado: 3000, saldoPendienteTotal: 7000 },
    planificacion: {
      montoVenta: 10000, montoSenaReserva: 1000, saldoAPlanificar: 9000, saldoReemplazo: 8000,
      pagosPlanVigente: 2000, recargosPlanVigente: 0, requiereRevision: true, montoPlanInicial: 10000,
    },
  };
  /** Seña editada después del plan (dato heredado): los dos saldos coinciden pero la base no cierra. */
  const senaEditada = {
    ...contexto,
    planificacion: { ...contexto.planificacion, montoSenaReserva: 2500, saldoReemplazo: 8000, requiereRevision: true },
  };
  const senaReserva = {
    id: "sena-reserva-3", monto: 1000, fechaPago: "2030-01-01T00:00:00.000Z", medioPago: "OTRO",
    referenciaCuotaUi: "Seña — pago previo por reserva", esPagoPrevioReserva: true,
  };
  const recargo = (c) => ({ ...c, montoRecargoManual: 300, montoTotalExigible: 3300, saldoPendiente: 3300, estaVencida: true });
  /** Plan vigente sin pagos en ninguna versión; la seña de la reserva no es un pago registrado. */
  const sinPagos = {
    ...contexto,
    cuotas: [recargo(cuota(1, 3000)), cuota(2, 3000), cuota(3, 3000)],
    pagos: [senaReserva],
    resumen: { ...contexto.resumen, montoTotalPagado: 1000, saldoPendienteTotal: 9300 },
    planificacion: { ...contexto.planificacion, saldoReemplazo: 9300, pagosPlanVigente: 0, recargosPlanVigente: 300 },
  };

  it("con pagos, ofrece reemplazar y el formulario recibe el saldo del servidor y los pagos registrados", async () => {
    const user = userEvent.setup();
    renderPagina();

    await user.click(await screen.findByRole("button", { name: "Reemplazar plan" }));

    const form = screen.getByTestId("plan-form-reemplazo");
    expect(form).toHaveAttribute("data-saldo", "8000");
    expect(form).toHaveAttribute("data-correccion", "false");
    expect(form).toHaveAttribute("data-pagos", "1000");
    expect(form).toHaveAttribute("data-recargos", "0");
  });

  it("sin pagos registrados en ninguna versión ofrece corregir el plan, con los recargos incluidos en el saldo", async () => {
    const user = userEvent.setup();
    getPagosContextByVentaId.mockResolvedValue(sinPagos);
    renderPagina();

    await user.click(await screen.findByRole("button", { name: "Corregir plan" }));

    expect(screen.queryByRole("button", { name: "Reemplazar plan" })).not.toBeInTheDocument();
    const form = screen.getByTestId("plan-form-reemplazo");
    expect(form).toHaveAttribute("data-plan-id", "7");
    expect(form).toHaveAttribute("data-saldo", "9300");
    expect(form).toHaveAttribute("data-correccion", "true");
    expect(form).toHaveAttribute("data-pagos", "0");
    expect(form).toHaveAttribute("data-recargos", "300");
  });

  it("si el plan vigente no tiene pagos pero una versión anterior sí, es un reemplazo y no una corrección", async () => {
    const user = userEvent.setup();
    getPagosContextByVentaId.mockResolvedValue({
      ...sinPagos,
      planVigente: { ...contexto.planVigente, version: 2 },
      pagos: [{ ...contexto.pagos[0], planPagoId: 5, referenciaCuotaUi: "Cuota 1 · CUOTA (v1)" }, senaReserva],
      planificacion: { ...sinPagos.planificacion, recargosPlanVigente: 300 },
    });
    renderPagina();

    await user.click(await screen.findByRole("button", { name: "Reemplazar plan" }));

    expect(screen.getByTestId("plan-form-reemplazo")).toHaveAttribute("data-correccion", "false");
    expect(screen.getByTestId("plan-form-reemplazo")).toHaveAttribute("data-pagos", "1000");
  });

  it("con un backend que todavía no informa saldoReemplazo, usa el saldo del resumen como antes", async () => {
    const user = userEvent.setup();
    const { saldoReemplazo, requiereRevision, ...planificacionAnterior } = contexto.planificacion;
    getPagosContextByVentaId.mockResolvedValue({ ...contexto, planificacion: planificacionAnterior });
    renderPagina();

    await user.click(await screen.findByRole("button", { name: "Reemplazar plan" }));

    expect([saldoReemplazo, requiereRevision]).toEqual([8000, false]);
    expect(screen.getByTestId("plan-form-reemplazo")).toHaveAttribute("data-saldo", "8000");
  });

  it.each([
    ["el plan inicial incluye la seña (saldos distintos)", planHeredadoConSena],
    ["la seña cambió después del plan (saldos iguales)", senaEditada],
  ])("si la financiación requiere revisión, bloquea cobros, recargos, corrección y reemplazo; la consulta sigue: %s", async (_caso, ctx) => {
    getPagosContextByVentaId.mockResolvedValue({
      ...ctx,
      cuotas: [recargo(cuota(1, 3000)), cuota(2, 3000), cuota(3, 3000)],
      planificacion: { ...ctx.planificacion, causaRevision: "PLAN_INICIAL_NO_COINCIDE", correccionMonto: { habilitada: false } },
    });
    renderPagina();

    const aviso = await screen.findByRole("note");
    expect(aviso).toHaveTextContent(
      "La financiación de esta venta requiere revisión: el plan inicial no coincide con el monto de la venta menos la seña de la reserva."
    );
    expect(aviso).toHaveTextContent("Los saldos no están confirmados");
    expect(aviso).toHaveTextContent("La consulta y el historial siguen disponibles.");
    expect(screen.queryByRole("button", { name: /Reemplazar plan|Corregir plan|Corregir monto/ })).not.toBeInTheDocument();
    // M3 (AI-063): el servidor rechaza pagos y recargos; la pantalla no los ofrece.
    expect(screen.queryByRole("button", { name: "Registrar pago" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Aplicar recargo" })).not.toBeInTheDocument();
    expect(screen.getByText("Financiación en revisión: no se pueden registrar pagos ni recargos.")).toBeInTheDocument();
    expect(screen.getByText("Saldo pendiente (sin confirmar)")).toBeInTheDocument();
    // La consulta del cronograma sigue disponible.
    expect(screen.getAllByText(/Cuota/).length).toBeGreaterThan(0);
  });

  it.each([
    ["CORRECCION_MONTO_INCONSISTENTE", "una corrección de monto registrada no coincide con sus planes o con el monto actual de la venta"],
    ["REEMPLAZO_NO_CONSERVA_SALDO", "una versión del plan no coincide con el saldo que quedaba en la versión anterior"],
    ["CADENA_FINANCIACION_INCOMPLETA", "falta una versión en su historial de planes de pago"],
    ["CUOTAS_NO_COINCIDEN_CON_PLAN", "las cuotas de una versión del plan no suman el importe de ese plan"],
  ])("informa la causa de la revisión: %s", async (causaRevision, texto) => {
    getPagosContextByVentaId.mockResolvedValue({
      ...contexto,
      planificacion: { ...contexto.planificacion, requiereRevision: true, causaRevision },
    });
    renderPagina();

    expect(await screen.findByRole("note")).toHaveTextContent(texto);
  });

  it("si al releer el contexto la financiación pasa a revisión, deja de ofrecer cobros y reemplazo", async () => {
    const user = userEvent.setup();
    renderPagina();
    await user.click(await screen.findByRole("button", { name: "Registrar pago" }));

    getPagosContextByVentaId.mockResolvedValue(planHeredadoConSena);
    await user.click(screen.getByRole("button", { name: "Cancelar" }));

    expect(await screen.findByRole("note")).toHaveTextContent("requiere revisión");
    expect(screen.queryByRole("button", { name: "Registrar pago" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Reemplazar plan" })).not.toBeInTheDocument();
  });

  it("el formulario de reemplazo recibe los orígenes que admite el servidor", async () => {
    const user = userEvent.setup();
    getPagosContextByVentaId.mockResolvedValue({
      ...contexto,
      planificacion: { ...contexto.planificacion, origenesReemplazo: ["REFINANCIACION"] },
    });
    renderPagina();

    await user.click(await screen.findByRole("button", { name: "Reemplazar plan" }));

    expect(screen.getByTestId("plan-form-reemplazo")).toHaveAttribute("data-origenes", "REFINANCIACION");
  });
});

// AI-063 (M2): la corrección de monto se ofrece solo si el servidor la habilita y se abre con los datos
// que el operador estaba viendo.
describe("VentaPagosPage — corrección del monto de la venta", () => {
  const habilitada = {
    ...contexto,
    pagos: [],
    planificacion: {
      ...contexto.planificacion, montoSenaReserva: 1000, montoVenta: 10000, pagosPlanVigente: 0,
      correccionMonto: { habilitada: true, motivoNoHabilitada: null },
    },
    venta: { ...contexto.venta, monto: 10000 },
  };

  it("con la corrección habilitada abre el formulario con el plan, el monto y la seña vistos", async () => {
    const user = userEvent.setup();
    getPagosContextByVentaId.mockResolvedValue(habilitada);
    renderPagina();

    await user.click(await screen.findByRole("button", { name: "Corregir monto" }));

    const form = screen.getByTestId("plan-form-correccionMonto");
    expect(form).toHaveAttribute("data-plan-id", "7");
    expect(form).toHaveAttribute("data-monto-actual", "10000");
    expect(form).toHaveAttribute("data-sena", "1000");

    await user.click(screen.getByRole("button", { name: "Cerrar plan" }));
    await waitFor(() => expect(getPagosContextByVentaId).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId("plan-form-correccionMonto")).not.toBeInTheDocument();
  });

  it("sin habilitación del servidor no ofrece corregir el monto", async () => {
    getPagosContextByVentaId.mockResolvedValue({
      ...habilitada,
      planificacion: { ...habilitada.planificacion, correccionMonto: { habilitada: false, motivoNoHabilitada: "x" } },
    });
    renderPagina();

    await screen.findByRole("button", { name: /Corregir plan|Reemplazar plan/ });
    expect(screen.queryByRole("button", { name: "Corregir monto" })).not.toBeInTheDocument();
  });

  it("con un backend que no informa la corrección de monto, no la ofrece", async () => {
    renderPagina();

    await screen.findByRole("button", { name: "Reemplazar plan" });
    expect(screen.queryByRole("button", { name: "Corregir monto" })).not.toBeInTheDocument();
  });
});

// AI-063: cada versión muestra su origen, motivo, importe y vigencia; las versiones previas a la
// trazabilidad lo dicen en lugar de inventar un motivo.
describe("VentaPagosPage — historial de versiones del plan", () => {
  it("una versión creada por corrección de monto muestra origen, motivo y el detalle de la corrección", async () => {
    getPagosContextByVentaId.mockResolvedValue({
      ...contexto,
      planVigente: { ...contexto.planVigente, id: 8, version: 2, origen: "CORRECCION_MONTO", motivo: "Error de tipeo en el monto" },
      correccionesMonto: [{
        id: 1, montoAnterior: "10000.00", montoNuevo: "9000.00", senaConsiderada: "1000.00", moneda: "ARS",
        versionAnterior: 1, versionNueva: 2, planAnteriorId: 7, planNuevoId: 8,
      }],
    });
    renderPagina();

    expect(await screen.findByTestId("plan-origen")).toHaveTextContent("Corrección de monto (v2)");
    expect(screen.getByTestId("plan-motivo")).toHaveTextContent("Error de tipeo en el monto");
    const detalle = screen.getByTestId("plan-correccion-monto");
    expect(detalle).toHaveTextContent(/10\.000/);
    expect(detalle).toHaveTextContent(/9\.000/);
    expect(detalle).toHaveTextContent("v1 → v2");
    expect(screen.getByText("Importe del plan")).toBeInTheDocument();
    expect(screen.getByText("Vigente")).toBeInTheDocument();
  });

  it("el plan inicial no pide motivo", async () => {
    getPagosContextByVentaId.mockResolvedValue({ ...contexto, planVigente: { ...contexto.planVigente, origen: "INICIAL" } });
    renderPagina();

    expect(await screen.findByTestId("plan-origen")).toHaveTextContent("Plan inicial (v1)");
    expect(screen.queryByTestId("plan-motivo")).not.toBeInTheDocument();
  });

  it("una versión anterior a la trazabilidad se muestra como operación histórica sin motivo registrado", async () => {
    getPagosContextByVentaId.mockResolvedValue({ ...contexto, planVigente: { ...contexto.planVigente, version: 2, origen: null } });
    renderPagina();

    expect(await screen.findByTestId("plan-origen")).toHaveTextContent(TEXTO_OPERACION_HISTORICA);
    expect(TEXTO_OPERACION_HISTORICA).toBe("Operación histórica — motivo no registrado");
    expect(screen.queryByTestId("plan-correccion-monto")).not.toBeInTheDocument();
  });
});

// PR #434 (AI-063): sin un plan vigente único el servidor no elige uno ni informa un saldo. La pantalla
// muestra la inconsistencia, no ofrece crear un plan ni operar y deja consultar cada versión.
describe("VentaPagosPage — financiación sin plan vigente único", () => {
  const version = (id, numero, esVigente, cuotas) => ({
    id, nombre: `Plan v${numero}`, estadoPlan: "VIGENTE", tipoFinanciacion: "CUOTAS_FIJAS", moneda: "ARS",
    cantidadCuotas: cuotas.length, montoTotalPlanificado: 9000, montoFinanciado: 9000, montoAnticipo: 0,
    fechaInicio: "2030-01-01T00:00:00.000Z", version: numero, esVigente, origen: null, motivo: null, cuotas,
  });
  const revisionSinVigente = (causaRevision, resumen) => ({
    ...contexto,
    planVigente: null,
    cuotas: [],
    resumen: { ...contexto.resumen, ...resumen, cantidadCuotas: 0, cuotasPagas: 0, cuotasPendientes: 0 },
    planificacion: {
      ...contexto.planificacion, saldoReemplazo: null, pagosPlanVigente: null, recargosPlanVigente: null,
      requiereRevision: true, causaRevision, correccionMonto: { habilitada: false },
    },
  });
  const dosVigentes = {
    ...revisionSinVigente("MULTIPLES_PLANES_VIGENTES", { montoTotalPlanificado: null, saldoPendienteTotal: null }),
    planesHistoricos: [
      version(8, 2, true, [{ ...cuota(1, 9000), id: 81, planPagoId: 8, montoOriginal: 9000, montoTotalExigible: 9000 }]),
      version(7, 1, true, [cuota(1, 2000)]),
    ],
  };

  function expectSinOperaciones() {
    expect(screen.queryByRole("button", { name: "Crear plan" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("plan-form-crear")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Registrar pago|Aplicar recargo/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Reemplazar plan|Corregir plan|Corregir monto/ })).not.toBeInTheDocument();
  }

  it("con más de un plan vigente informa la causa, no muestra saldo ni ofrece operar o crear un plan", async () => {
    getPagosContextByVentaId.mockResolvedValue(dosVigentes);
    renderPagina();

    const aviso = await screen.findByRole("note");
    expect(aviso).toHaveTextContent(
      "La financiación de esta venta requiere revisión: hay más de un plan de pago marcado como vigente"
    );
    expect(aviso).toHaveTextContent("El saldo pendiente no se puede determinar.");
    expect(aviso).toHaveTextContent("La consulta y el historial siguen disponibles");
    // El saldo y el monto planificado no se presentan como confirmados (ni como 0).
    expect(screen.getAllByText(TEXTO_NO_DETERMINABLE)).toHaveLength(2);
    expect(screen.getByText("Saldo pendiente (sin confirmar)")).toBeInTheDocument();
    expect(screen.getByText("Financiación en revisión: no se pueden registrar pagos ni recargos.")).toBeInTheDocument();
    // No se elige un plan por defecto.
    expect(screen.getByText("Ninguna versión seleccionada.")).toBeInTheDocument();
    expect(screen.getByText("No hay cuotas para mostrar.")).toBeInTheDocument();
    expectSinOperaciones();
  });

  it("permite consultar cada versión marcada como vigente, sin acciones de cobro", async () => {
    const user = userEvent.setup();
    getPagosContextByVentaId.mockResolvedValue(dosVigentes);
    renderPagina();

    await user.click(await screen.findByRole("button", { name: "Versión" }));
    expect(screen.getByRole("option", { name: "v2 (marcada vigente)" })).toBeInTheDocument();
    await user.click(screen.getByRole("option", { name: "v1 (marcada vigente)" }));

    expect(screen.getByTestId("plan-origen")).toHaveTextContent(TEXTO_OPERACION_HISTORICA);
    expect(screen.getByText("Marcada como vigente (en revisión)")).toBeInTheDocument();
    expect(
      screen.getByText("Vista de consulta — financiación en revisión (sin acciones de cobro).")
    ).toBeInTheDocument();
    expect(screen.queryByText("Reemplazado el")).not.toBeInTheDocument();
    expect(screen.getByRole("cell", { name: "CUOTA" })).toBeInTheDocument();
    expectSinOperaciones();
  });

  it("con la cadena de versiones incompleta y sin plan vigente no ofrece crear la versión que falta", async () => {
    getPagosContextByVentaId.mockResolvedValue({
      ...revisionSinVigente("CADENA_FINANCIACION_INCOMPLETA", {}),
      planesHistoricos: [{ ...version(9, 2, false, [cuota(1, 3000)]) }],
    });
    renderPagina();

    const aviso = await screen.findByRole("note");
    expect(aviso).toHaveTextContent("falta una versión en su historial de planes de pago");
    expect(aviso).toHaveTextContent("El saldo pendiente no está confirmado.");
    expect(screen.getByText("Saldo pendiente (sin confirmar)")).toBeInTheDocument();
    expect(screen.queryByText(TEXTO_NO_DETERMINABLE)).not.toBeInTheDocument();
    expectSinOperaciones();
  });

  it("una venta sin planes y sin revisión sigue ofreciendo crear el plan", async () => {
    getPagosContextByVentaId.mockResolvedValue({
      ...contexto,
      planVigente: null,
      cuotas: [],
      planificacion: { ...contexto.planificacion, saldoReemplazo: null, requiereRevision: false, causaRevision: null },
    });
    renderPagina();

    expect(await screen.findByRole("button", { name: "Crear plan" })).toBeInTheDocument();
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });
});
