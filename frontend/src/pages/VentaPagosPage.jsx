// src/pages/VentaPagosPage.jsx
// Pagos por venta: contexto, plan vigente, cronograma, registro de pagos.

import { useEffect, useState, useCallback, useMemo, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import { ArrowLeft, Wallet, CalendarRange, History } from "lucide-react";
import { getPagosContextByVentaId } from "../lib/api/pagos";
import { fmtFecha } from "../components/Table/TablaVentas/utils/formatters";
import { fmtFechaVencimiento } from "../lib/fechas";
import { getLoteIdFormatted } from "../components/Table/TablaLotes/utils/getters";
import PlanCrearForm from "../components/Pagos/PlanCrearForm";
import PagoRegistrarCard from "../components/Pagos/PagoRegistrarCard";
import RecargoAplicarCard from "../components/Pagos/RecargoAplicarCard";
import SuccessAnimation from "../components/Cards/Base/SuccessAnimation.jsx";
import Can from "../components/Can";
import { PERMISSIONS } from "../lib/auth/rbac";
import { fmtMonto, fmtMontoSinMoneda } from "../utils/pagoUtils";
import { senaEnOtraMoneda } from "../utils/ventaState";
import NiceSelect from "../components/Base/NiceSelect";
import "../components/Cards/Base/cards.css";
import "../styles/venta-pagos.css";

const SUCCESS_ANIM_MS = 1500;
const MSG_PLAN_CREADO = "¡Plan de pago creado exitosamente!";
const MSG_PAGO_REGISTRADO = "¡Pago registrado exitosamente!";
const MSG_RECARGO_APLICADO = "¡Recargo aplicado exitosamente!";
const MSG_PLAN_REEMPLAZADO = "¡Plan de pago reemplazado exitosamente!";
const MSG_PLAN_CORREGIDO = "¡Plan de pago corregido exitosamente!";
const MSG_MONTO_CORREGIDO = "¡Monto de la venta corregido! Se generó una nueva versión del plan.";
const MSG_REFRESH_FALLIDO =
  "La operación se completó pero no se pudo actualizar la vista. Actualizá la página para ver los datos al día.";
const MSG_REFRESH_AL_CERRAR_FALLIDO =
  "No se pudo actualizar la vista. Actualizá la página para ver los datos al día.";

/** Origen de cada versión del plan (AI-063). null: versión anterior a la trazabilidad. */
const ORIGEN_PLAN_LABEL = {
  INICIAL: "Plan inicial",
  CORRECCION: "Corrección del plan",
  REFINANCIACION: "Refinanciación",
  CORRECCION_MONTO: "Corrección de monto",
};
export const TEXTO_OPERACION_HISTORICA = "Operación histórica — motivo no registrado";
/** Importe que el servidor no puede determinar (más de un plan vigente, AI-063). */
export const TEXTO_NO_DETERMINABLE = "No determinable";

/** Causa de la revisión que informa el servidor (#315, AI-063). */
const CAUSA_REVISION_TEXTO = {
  MULTIPLES_PLANES_VIGENTES:
    "hay más de un plan de pago marcado como vigente y no se puede determinar cuál rige la deuda",
  CADENA_FINANCIACION_INCOMPLETA:
    "falta una versión en su historial de planes de pago (no está la versión inicial o hay un salto entre versiones)",
  PLAN_INICIAL_NO_COINCIDE: "el plan inicial no coincide con el monto de la venta menos la seña de la reserva",
  CORRECCION_MONTO_INCONSISTENTE:
    "una corrección de monto registrada no coincide con sus planes o con el monto actual de la venta",
  REEMPLAZO_NO_CONSERVA_SALDO:
    "una versión del plan no coincide con el saldo que quedaba en la versión anterior (cuotas y recargos menos pagos)",
  CUOTAS_NO_COINCIDEN_CON_PLAN: "las cuotas de una versión del plan no suman el importe de ese plan (sin contar recargos)",
  MONEDA_PLANES_DISTINTAS: "las versiones del plan de pago no están todas en la misma moneda",
};

// Comprador: nombre + apellido o razón social
const getCompradorLabel = (comprador) => {
  if (!comprador) return "—";
  const rs = comprador.razonSocial?.trim();
  if (rs) return rs;
  const n = comprador.nombre?.trim() ?? "";
  const a = comprador.apellido?.trim() ?? "";
  return [n, a].filter(Boolean).join(" ").trim() || "—";
};

/** Lista legible de compradores (compradores[] + fallback comprador principal). */
const formatCompradoresVenta = (venta) => {
  if (!venta) return "—";
  const multi = Array.isArray(venta.compradores) ? venta.compradores : [];
  const list =
    multi.length > 0 ? multi : venta.comprador ? [venta.comprador] : [];
  const labels = list.map(getCompradorLabel).filter((s) => s && s !== "—");
  if (!labels.length) return "—";
  return labels.join(", ");
};

// Badge para estado de venta / estado de cobro
const getEstadoBadgeClass = (estado) => {
  const s = String(estado || "").toUpperCase();
  if (s === "PAGO_COMPLETO" || s === "ESCRITURADO") return "vp-badge--success";
  if (s === "EN_CURSO" || s === "CON_BOLETO") return "vp-badge--warn";
  if (s === "PENDIENTE" || s === "INICIADA") return "vp-badge--muted";
  if (s === "CANCELADA") return "vp-badge--danger";
  return "vp-badge--muted";
};

// Badge para estado de cuota (PENDIENTE, PAGO_PARCIAL, PAGA)
const getCuotaBadgeClass = (estado) => {
  const s = String(estado || "").toUpperCase();
  if (s === "PAGA") return "vp-badge--PAGA";
  if (s === "PAGO_PARCIAL") return "vp-badge--PAGO_PARCIAL";
  return "vp-badge--PENDIENTE";
};

export default function VentaPagosPage() {
  const { ventaId } = useParams();
  const navigate = useNavigate();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [data, setData] = useState(null);
  const [showFormPlan, setShowFormPlan] = useState(false);
  const [showFormPago, setShowFormPago] = useState(false);
  const [showRecargoModal, setShowRecargoModal] = useState(false);
  const [showReemplazoModal, setShowReemplazoModal] = useState(false);
  /** Datos fijados al abrir la corrección de monto: no cambian aunque la vista se actualice. */
  const [correccionMontoAbierta, setCorreccionMontoAbierta] = useState(null);
  const [cuotaRecargoSeleccionada, setCuotaRecargoSeleccionada] = useState(null);
  const [successAnimMessage, setSuccessAnimMessage] = useState(null);
  const [contextRefreshWarning, setContextRefreshWarning] = useState(null);
  const successAnimTimerRef = useRef(null);
  /** Id del plan cuyo detalle y cronograma se muestran; al cargar / tras reemplazo se sincroniza con el vigente. */
  const [selectedPlanId, setSelectedPlanId] = useState(null);
  const prevVigentePlanIdRef = useRef(null);

  const fetchContext = useCallback(async (options = {}) => {
    const { showLoading = true } = options;
    const id = parseInt(ventaId, 10);
    if (isNaN(id)) {
      setError("ID de venta inválido");
      if (showLoading) setLoading(false);
      return { ok: false };
    }
    if (showLoading) {
      setLoading(true);
      setError(null);
    }
    try {
      const result = await getPagosContextByVentaId(id);
      setData(result);
      setContextRefreshWarning(null);
      return { ok: true };
    } catch (err) {
      if (showLoading) {
        setError(err?.message || "Error al cargar el contexto de pagos");
      } else {
        console.error("Error al actualizar el contexto de pagos:", err);
      }
      return { ok: false };
    } finally {
      if (showLoading) setLoading(false);
    }
  }, [ventaId]);

  useEffect(() => {
    fetchContext();
  }, [fetchContext]);

  useEffect(() => {
    prevVigentePlanIdRef.current = null;
  }, [ventaId]);

  useEffect(() => {
    const vid = data?.planVigente?.id;
    if (vid == null) return;
    if (prevVigentePlanIdRef.current === null) {
      setSelectedPlanId(vid);
      prevVigentePlanIdRef.current = vid;
      return;
    }
    if (prevVigentePlanIdRef.current !== vid) {
      setSelectedPlanId(vid);
      prevVigentePlanIdRef.current = vid;
    }
  }, [data?.planVigente?.id]);

  useEffect(() => {
    return () => {
      if (successAnimTimerRef.current) clearTimeout(successAnimTimerRef.current);
    };
  }, []);

  const showSuccessThenRefresh = useCallback(async (message) => {
    if (successAnimTimerRef.current) clearTimeout(successAnimTimerRef.current);
    setSuccessAnimMessage(message);
    successAnimTimerRef.current = setTimeout(() => {
      setSuccessAnimMessage(null);
      successAnimTimerRef.current = null;
    }, SUCCESS_ANIM_MS);
    const { ok } = await fetchContext({ showLoading: false });
    if (!ok) setContextRefreshWarning(MSG_REFRESH_FALLIDO);
  }, [fetchContext]);

  // #399: un formulario puede cerrarse después de un rechazo por concurrencia (otro operador
  // registró un pago o reemplazó el plan). Al cerrarlo se vuelve a leer el contexto, para no seguir
  // mostrando un plan, una cuota o un saldo que ya cambiaron. No reintenta la operación.
  const cerrarYActualizar = useCallback(async (cerrar) => {
    cerrar();
    const { ok } = await fetchContext({ showLoading: false });
    if (!ok) setContextRefreshWarning(MSG_REFRESH_AL_CERRAR_FALLIDO);
  }, [fetchContext]);

  const handlePlanCreado = useCallback(() => {
    setShowFormPlan(false);
    showSuccessThenRefresh(MSG_PLAN_CREADO);
  }, [showSuccessThenRefresh]);

  const handlePagoRegistrado = useCallback(() => {
    setShowFormPago(false);
    showSuccessThenRefresh(MSG_PAGO_REGISTRADO);
  }, [showSuccessThenRefresh]);

  const handleRecargoAplicado = useCallback(() => {
    setShowRecargoModal(false);
    setCuotaRecargoSeleccionada(null);
    showSuccessThenRefresh(MSG_RECARGO_APLICADO);
  }, [showSuccessThenRefresh]);

  const handlePlanReemplazado = useCallback((esCorreccion) => {
    setShowReemplazoModal(false);
    showSuccessThenRefresh(esCorreccion ? MSG_PLAN_CORREGIDO : MSG_PLAN_REEMPLAZADO);
  }, [showSuccessThenRefresh]);

  const handleMontoCorregido = useCallback(() => {
    setCorreccionMontoAbierta(null);
    showSuccessThenRefresh(MSG_MONTO_CORREGIDO);
  }, [showSuccessThenRefresh]);

  const planVista = useMemo(() => {
    const pv = data?.planVigente;
    const hist = data?.planesHistoricos ?? [];
    if (!pv) {
      // Sin un plan vigente único (p. ej. más de un plan vigente, AI-063) el servidor manda todas las
      // versiones en el historial: se consulta la que se elija, sin acciones; no se elige una por defecto.
      const elegida =
        selectedPlanId == null ? null : hist.find((p) => Number(p.id) === Number(selectedPlanId));
      if (elegida) return { plan: elegida, cuotas: elegida.cuotas ?? [], esHistorico: true };
      return { plan: null, cuotas: [], esHistorico: false };
    }
    const effectiveId = selectedPlanId ?? pv.id;
    if (Number(effectiveId) === Number(pv.id)) {
      return { plan: pv, cuotas: data?.cuotas ?? [], esHistorico: false };
    }
    const h = hist.find((p) => Number(p.id) === Number(effectiveId));
    if (h) {
      return { plan: h, cuotas: h.cuotas ?? [], esHistorico: true };
    }
    return { plan: pv, cuotas: data?.cuotas ?? [], esHistorico: false };
  }, [data, selectedPlanId]);

  const versionOptions = useMemo(() => {
    const pv = data?.planVigente;
    const hist = [...(data?.planesHistoricos ?? [])].sort(
      (a, b) => (b.version ?? 0) - (a.version ?? 0)
    );
    if (!pv) {
      return hist.map((p) => ({
        id: p.id,
        label: p.esVigente ? `v${p.version} (marcada vigente)` : `v${p.version}`,
      }));
    }
    return [
      { id: pv.id, label: `Vigente (v${pv.version})` },
      ...hist.map((p) => ({ id: p.id, label: `v${p.version}` })),
    ];
  }, [data?.planVigente, data?.planesHistoricos]);

  const versionNiceSelectOptions = useMemo(
    () => versionOptions.map((o) => ({ value: o.id, label: o.label })),
    [versionOptions]
  );

  // AI-071 (#430): la venta y el plan tienen cada uno su moneda y no se mezclan.
  // - monedaVenta: monto de la venta.
  // - monedaSena: seña de la reserva (AI-080); si el servidor no la informa, la de la venta.
  // - monedaPlan: cuotas, pagos, recargos y saldos del plan vigente.
  // - monedaResumen: la del resumen que arma el servidor (la del plan vigente; sin plan, la de la venta).
  const monedaVenta = data?.venta?.moneda ?? null;
  const monedaPlan = data?.planVigente?.moneda ?? null;
  const monedaResumen = monedaPlan ?? monedaVenta ?? "ARS";
  const monedaVistaPlan = planVista.plan?.moneda ?? monedaResumen;
  const planEnOtraMoneda = monedaPlan != null && monedaVenta != null && monedaPlan !== monedaVenta;
  const montoSena = Number(data?.planificacion?.montoSenaReserva) || 0;
  const monedaSena = data?.planificacion?.monedaSenaReserva ?? monedaVenta;
  const senaNoDescontable = senaEnOtraMoneda(montoSena, monedaSena, monedaVenta);

  /** Moneda de una fila del historial: la seña trae la suya; un pago, la del plan al que se imputó. */
  const monedaDePago = useCallback(
    (p) => {
      if (p?.moneda) return p.moneda;
      const planId = p?.cuotaHistorica?.planPagoId ?? p?.planPagoId;
      const planes = [data?.planVigente, ...(data?.planesHistoricos ?? [])].filter(Boolean);
      const plan = planes.find((x) => Number(x.id) === Number(planId));
      return plan?.moneda ?? monedaResumen;
    },
    [data?.planVigente, data?.planesHistoricos, monedaResumen]
  );

  // Cuota habilitada: primera del plan vigente con saldoPendiente > 0, ordenada por numeroCuota ASC
  const cuotaHabilitada = useMemo(() => {
    const list = (data?.cuotas ?? []).filter((c) => Number(c.saldoPendiente) > 0);
    if (list.length === 0) return null;
    const sorted = [...list].sort((a, b) => (a.numeroCuota ?? 0) - (b.numeroCuota ?? 0));
    return sorted[0] ?? null;
  }, [data?.cuotas]);

  const modoConsultaCancelada = useMemo(
    () => String(data?.venta?.estado ?? "").toUpperCase() === "CANCELADA",
    [data?.venta?.estado]
  );

  /** Monto planificado = pagado + saldo (coherente con recargos y reemplazos). */
  const resumenCoherente = useMemo(() => {
    const r = data?.resumen ?? {};
    const p = Number(r.montoTotalPagado);
    const s = Number(r.saldoPendienteTotal);
    const pagado = Number.isFinite(p) ? p : 0;
    const saldo = Number.isFinite(s) ? s : 0;
    // El servidor manda null cuando el saldo no es determinable (más de un plan vigente, AI-063):
    // no se muestra 0 ni un saldo armado en la pantalla.
    const saldoDeterminable = r.saldoPendienteTotal !== null;
    return {
      ...r,
      saldoDeterminable,
      montoPlanificado: saldoDeterminable ? Math.round((pagado + saldo) * 100) / 100 : null,
    };
  }, [
    data?.resumen?.montoTotalPagado,
    data?.resumen?.saldoPendienteTotal,
    data?.resumen?.cantidadCuotas,
    data?.resumen?.cuotasPagas,
    data?.resumen?.cuotasVencidas,
    data?.resumen?.montoTotalPlanificado,
  ]);

  /**
   * Saldo que refinancia el reemplazo según el servidor (Σ exigible − Σ pagos del plan vigente,
   * AI-063) y si la base de la financiación requiere revisión (plan inicial ≠ monto − seña, #315).
   * El servidor es la autoridad: rechaza el reemplazo en ese caso. Si todavía no informa
   * `requiereRevision`, se usa como antes la diferencia entre ese saldo y el del resumen.
   */
  const saldoReemplazo = useMemo(() => {
    const planificacion = data?.planificacion;
    const delServidor = planificacion?.saldoReemplazo;
    const resumen = Number(data?.resumen?.saldoPendienteTotal);
    if (delServidor == null) return { importe: resumen, requiereRevision: false, resumen };
    const importe = Number(delServidor);
    const requiereRevision =
      typeof planificacion?.requiereRevision === "boolean"
        ? planificacion.requiereRevision
        : Math.round(importe * 100) !== Math.round(resumen * 100);
    const recargos = Number(planificacion?.recargosPlanVigente);
    return {
      importe,
      requiereRevision,
      resumen,
      recargosIncluidos: Number.isFinite(recargos) ? recargos : null,
    };
  }, [data?.planificacion, data?.resumen?.saldoPendienteTotal]);

  /** Pagos registrados en la venta (todas las versiones del plan); la seña de la reserva no cuenta. */
  const pagosRegistradosVenta = useMemo(() => {
    const total = (data?.pagos ?? [])
      .filter((p) => !p.esPagoPrevioReserva)
      .reduce((acc, p) => acc + (Number(p.monto) || 0), 0);
    return Math.round(total * 100) / 100;
  }, [data?.pagos]);

  // R-14: sin ningún pago registrado el reemplazo corrige la carga del plan; con pagos (aunque sean
  // de versiones anteriores) cambia las condiciones de una deuda en curso y se llama reemplazo.
  const esCorreccionPlan = pagosRegistradosVenta === 0;
  const accionReemplazoPlan = esCorreccionPlan ? "Corregir plan" : "Reemplazar plan";

  const reemplazoAplicable =
    !modoConsultaCancelada && !planVista.esHistorico && Boolean(data?.planVigente?.id);

  const puedeMostrarReemplazoPlan =
    reemplazoAplicable &&
    !saldoReemplazo.requiereRevision &&
    !Number.isNaN(saldoReemplazo.importe) &&
    saldoReemplazo.importe > 0;

  // M3 (AI-063): con la financiación en revisión el servidor rechaza pagos, recargos, reemplazos y
  // correcciones de monto; la pantalla no los ofrece y no presenta el saldo como deuda confirmada.
  // Sin plan vigente único (más de un vigente o cadena de versiones incompleta) decide el servidor.
  const financiacionEnRevision = data?.planVigente?.id
    ? saldoReemplazo.requiereRevision
    : data?.planificacion?.requiereRevision === true;
  const revisionSinPlanVigente = !data?.planVigente && financiacionEnRevision;
  const avisoFinanciacionRevision = financiacionEnRevision && !modoConsultaCancelada;
  const causaRevisionTexto =
    CAUSA_REVISION_TEXTO[data?.planificacion?.causaRevision] ?? CAUSA_REVISION_TEXTO.PLAN_INICIAL_NO_COINCIDE;

  const puedeAplicarRecargoCuota = (c) =>
    !financiacionEnRevision && Boolean(c?.estaVencida) && Number(c?.saldoPendiente) > 0;

  /** Elegibilidad que calcula el servidor (estado, pagos, recargos, documentos, revisión). */
  const correccionMontoInfo = data?.planificacion?.correccionMonto ?? null;
  const puedeCorregirMonto =
    reemplazoAplicable && !financiacionEnRevision && Boolean(correccionMontoInfo?.habilitada);

  const abrirCorreccionMonto = () => {
    const pv = data?.planVigente;
    if (!pv) return;
    setCorreccionMontoAbierta({
      planId: pv.id,
      nombrePlanActual: pv.nombre,
      version: pv.version,
      tipoFinanciacion: pv.tipoFinanciacion,
      cantidadCuotas: pv.cantidadCuotas,
      moneda: pv.moneda ?? "ARS",
      montoActual: Number(data?.planificacion?.montoVenta ?? data?.venta?.monto),
      sena: senaNoDescontable ? 0 : montoSena,
      // AI-080: la seña en otra moneda no se resta; el plan vigente pudo armarse por cualquier total.
      senaSinDescontar: senaNoDescontable ? { monto: montoSena, moneda: monedaSena } : null,
      capitalActual: senaNoDescontable ? Number(pv.montoTotalPlanificado) : undefined,
    });
  };

  /** Corrección de monto que creó la versión mostrada (si la hay). */
  const correccionDeLaVersion = useMemo(() => {
    const id = planVista.plan?.id;
    if (id == null) return null;
    return (data?.correccionesMonto ?? []).find((c) => Number(c.planNuevoId) === Number(id)) ?? null;
  }, [data?.correccionesMonto, planVista.plan?.id]);

  const mostrarAccionesCronograma =
    Boolean(data?.planVigente) && !planVista.esHistorico && !modoConsultaCancelada;
  const mostrarAvisoCobrosRevision =
    financiacionEnRevision && !planVista.esHistorico && !modoConsultaCancelada;
  const planVersionNiceSelectValue = selectedPlanId ?? data?.planVigente?.id ?? "";

  const volverAVentas = () => navigate("/ventas");
  const botonVolver = (
    <button type="button" className="vp-btn-volver" onClick={volverAVentas}>
      <ArrowLeft size={18} />
      Volver a ventas
    </button>
  );

  if (loading) {
    return (
      <div className="container py-4">
        <div className="d-flex justify-content-center align-items-center" style={{ minHeight: "40vh" }}>
          <div className="spinner-border text-primary" role="status" />
          <span className="ms-2 text-muted">Cargando pagos…</span>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="container py-4">
        <div className="alert alert-danger mb-3">{error}</div>
        {botonVolver}
      </div>
    );
  }

  const { venta, planVigente, pagos = [] } = data ?? {};
  const totalCuotas = resumenCoherente.cantidadCuotas ?? 0;
  const cuotasVencidas = resumenCoherente.cuotasVencidas ?? 0;
  const loteDisplay = getLoteIdFormatted(venta?.lote);

  return (
    <div className="container py-4">
      <SuccessAnimation show={Boolean(successAnimMessage)} message={successAnimMessage ?? ""} />

      {contextRefreshWarning ? (
        <div
          className="alert alert-warning alert-dismissible vp-refresh-warning mb-3"
          role="alert"
        >
          {contextRefreshWarning}
          <button
            type="button"
            className="btn-close"
            aria-label="Cerrar"
            onClick={() => setContextRefreshWarning(null)}
          />
        </div>
      ) : null}

      {/* A. Encabezado / contexto de venta */}
      <div className="vp-header d-flex justify-content-between align-items-start flex-wrap gap-3">
        <div className="vp-header__main flex-grow-1 min-w-0">
          <h1 className="vp-title">Pagos — Venta {venta?.numero ?? ventaId}</h1>
          <div className="vp-header__secondary">
            <div className="vp-header__badges" role="group" aria-label="Estados">
              <span className={`vp-badge ${getEstadoBadgeClass(venta?.estado)}`}>
                {venta?.estado ?? "—"}
              </span>
              <span className={`vp-badge ${getEstadoBadgeClass(venta?.estadoCobro)}`}>
                Cobro: {venta?.estadoCobro ?? "—"}
              </span>
            </div>
            {modoConsultaCancelada ? (
              <p className="vp-header__consulta-hint">
                Venta cancelada — solo consulta (sin crear plan, registrar pagos ni aplicar recargos).
              </p>
            ) : null}
            <div className="vp-header__meta vp-context">
              <span className="vp-context-item">
                <span className="vp-context-label">Fecha:</span> {fmtFecha(venta?.fechaVenta)}
              </span>
              <span
                className="vp-context-item"
                title={venta?.moneda ? "Monto en la moneda pactada de la venta." : undefined}
              >
                <span className="vp-context-label">Monto venta:</span>{" "}
                {/* Solo la moneda de la venta: el plan puede estar en otra (AI-071, #430). */}
                {venta?.moneda ? fmtMonto(venta?.monto, venta.moneda) : fmtMontoSinMoneda(venta?.monto)}
              </span>
              {planEnOtraMoneda || senaNoDescontable ? (
                <span
                  className="vp-context-item vp-badge vp-badge--warn"
                  data-testid="indicador-monedas"
                  title="El plan de pagos y la seña tienen su propia moneda. No hay tipo de cambio: los importes no se suman ni se convierten."
                >
                  Venta en {monedaVenta}
                  {planEnOtraMoneda ? ` · plan en ${monedaPlan}` : ""}
                  {senaNoDescontable ? ` · seña en ${monedaSena}` : ""}
                </span>
              ) : null}
              <span className="vp-context-item">
                <span className="vp-context-label">Lote:</span> {loteDisplay}
              </span>
              <span className="vp-context-item vp-context-item--block-sm">
                <span className="vp-context-label">
                  Comprador{Array.isArray(venta?.compradores) && venta.compradores.length > 1 ? "es" : ""}:
                </span>{" "}
                {formatCompradoresVenta(venta)}
              </span>
            </div>
          </div>
        </div>
        {botonVolver}
      </div>

      {/* B. Resumen financiero (global operativo; cuotas del plan vigente) */}
      <div className="row g-3 mb-4 vp-summary-row">
        <div className="col-6 col-md-4 col-xl-2">
          <div className="vp-summary-card vp-summary-card--highlight">
            <div className="vp-summary-label">Monto planificado</div>
            <div className="vp-summary-value">
              {resumenCoherente.saldoDeterminable
                ? fmtMonto(resumenCoherente.montoPlanificado, monedaResumen)
                : TEXTO_NO_DETERMINABLE}
            </div>
          </div>
        </div>
        <div className="col-6 col-md-4 col-xl-2">
          <div className="vp-summary-card vp-summary-card--highlight">
            <div className="vp-summary-label">Monto pagado</div>
            <div className="vp-summary-value vp-summary-value--success">
              {fmtMonto(resumenCoherente.montoTotalPagado, monedaResumen)}
            </div>
          </div>
        </div>
        <div className="col-6 col-md-4 col-xl-2">
          <div className="vp-summary-card vp-summary-card--highlight">
            <div className="vp-summary-label">
              {financiacionEnRevision ? "Saldo pendiente (sin confirmar)" : "Saldo pendiente"}
            </div>
            <div className="vp-summary-value vp-summary-value--warn">
              {resumenCoherente.saldoDeterminable
                ? fmtMonto(resumenCoherente.saldoPendienteTotal, monedaResumen)
                : TEXTO_NO_DETERMINABLE}
            </div>
          </div>
        </div>
        <div className="col-6 col-md-4 col-xl-2">
          <div className="vp-summary-card">
            <div className="vp-summary-label">Cuotas pagas</div>
            <div className="vp-summary-value">{resumenCoherente.cuotasPagas ?? 0}</div>
          </div>
        </div>
        <div className="col-6 col-md-4 col-xl-2">
          <div className="vp-summary-card">
            <div className="vp-summary-label">Cuotas totales</div>
            <div className="vp-summary-value">{totalCuotas}</div>
          </div>
        </div>
        <div className="col-6 col-md-4 col-xl-2">
          <div
            className={`vp-summary-card${cuotasVencidas > 0 ? " vp-summary-card--vencidas-alert" : ""}`}
          >
            <div className="vp-summary-label">Cuotas vencidas</div>
            <div
              className={`vp-summary-value${cuotasVencidas > 0 ? " vp-summary-value--danger-soft" : ""}`}
            >
              {cuotasVencidas}
            </div>
          </div>
        </div>
      </div>

      {(planEnOtraMoneda && montoSena > 0) || senaNoDescontable ? (
        <p className="text-muted small mb-4" role="note" data-testid="nota-sena-otra-moneda">
          Los importes del resumen están en {monedaResumen}, la moneda {monedaPlan ? "del plan" : "de la venta"}. La
          seña de la reserva ({fmtMonto(montoSena, monedaSena)}) está en{" "}
          {senaNoDescontable ? "otra moneda que la venta: no se suma ni se descuenta." : "la moneda de la venta y no se suma."}
        </p>
      ) : null}

      {/* C. Plan de pago (visor por versión) o formulario de creación. Con la financiación en revisión
          y sin plan vigente único no se ofrece crear un plan: queda la consulta de las versiones. */}
      {planVigente || revisionSinPlanVigente ? (
        <div
          className={`vp-summary-card vp-section-block mb-4${planVista.esHistorico ? " vp-summary-card--historico" : ""}`}
        >
          <div className="vp-plan-vigente-header">
            <h5 className="vp-section-title vp-section-title--with-icon mb-0">
              <Wallet className="vp-section-title__icon" size={18} strokeWidth={2} aria-hidden />
              Plan de pago
            </h5>
            <div className="vp-plan-header-actions">
              {versionOptions.length > (planVigente ? 1 : 0) ? (
                <div
                  className="vp-plan-version-ns"
                  role="group"
                  aria-label="Versión del plan de pago"
                >
                  <NiceSelect
                    value={planVersionNiceSelectValue}
                    options={versionNiceSelectOptions}
                    placeholder="Versión"
                    onChange={(v) => {
                      const n = Number(v);
                      if (!Number.isNaN(n)) setSelectedPlanId(n);
                    }}
                  />
                </div>
              ) : null}
              {puedeMostrarReemplazoPlan ? (
                <Can permission={PERMISSIONS.SALE_EDIT}>
                  <button
                    type="button"
                    className="vp-btn-crear-plan"
                    onClick={() => setShowReemplazoModal(true)}
                  >
                    {accionReemplazoPlan}
                  </button>
                </Can>
              ) : null}
              {puedeCorregirMonto ? (
                <Can permission={PERMISSIONS.SALE_EDIT}>
                  <button type="button" className="vp-btn-crear-plan" onClick={abrirCorreccionMonto}>
                    Corregir monto
                  </button>
                </Can>
              ) : null}
            </div>
          </div>
          {avisoFinanciacionRevision && planVigente ? (
            <p className="text-muted small mb-2" role="note">
              La financiación de esta venta requiere revisión: {causaRevisionTexto}. Hasta conciliarla no se
              pueden registrar pagos ni recargos, corregir el monto ni corregir o reemplazar el plan. Los
              saldos no están confirmados: el de las cuotas es {fmtMonto(saldoReemplazo.importe, monedaResumen)} y el
              del resumen es {fmtMonto(saldoReemplazo.resumen, monedaResumen)}. La consulta y el historial siguen
              disponibles.
            </p>
          ) : null}
          {avisoFinanciacionRevision && !planVigente ? (
            <p className="text-muted small mb-2" role="note">
              La financiación de esta venta requiere revisión: {causaRevisionTexto}. Hasta conciliarla no se
              pueden registrar pagos ni recargos, corregir el monto ni crear, corregir o reemplazar el plan.
              {resumenCoherente.saldoDeterminable
                ? " El saldo pendiente no está confirmado."
                : " El saldo pendiente no se puede determinar."}{" "}
              La consulta y el historial siguen disponibles: elegí una versión para ver su cronograma.
            </p>
          ) : null}
          {planVista.plan ? (
            <div className="vp-plan-grid">
              <div className="vp-plan-field">
                <div className="vp-plan-field__label">Nombre</div>
                <div className="vp-plan-field__value">{planVista.plan?.nombre ?? "—"}</div>
              </div>
              <div className="vp-plan-field">
                <div className="vp-plan-field__label">Tipo financiación</div>
                <div className="vp-plan-field__value">{planVista.plan?.tipoFinanciacion ?? "—"}</div>
              </div>
              <div className="vp-plan-field">
                <div className="vp-plan-field__label">Moneda</div>
                <div className="vp-plan-field__value">{planVista.plan?.moneda ?? "—"}</div>
              </div>
              <div className="vp-plan-field">
                <div className="vp-plan-field__label">Cantidad de cuotas</div>
                <div className="vp-plan-field__value">{planVista.plan?.cantidadCuotas ?? "—"}</div>
              </div>
              <div className="vp-plan-field">
                <div className="vp-plan-field__label">Anticipo</div>
                <div className="vp-plan-field__value">
                  {fmtMonto(planVista.plan?.montoAnticipo, monedaVistaPlan)}
                </div>
              </div>
              <div className="vp-plan-field">
                <div className="vp-plan-field__label">Monto financiado</div>
                <div className="vp-plan-field__value">
                  {fmtMonto(planVista.plan?.montoFinanciado, monedaVistaPlan)}
                </div>
              </div>
              <div className="vp-plan-field">
                <div className="vp-plan-field__label">Fecha inicio</div>
                <div className="vp-plan-field__value">{fmtFecha(planVista.plan?.fechaInicio)}</div>
              </div>
              <div className="vp-plan-field">
                <div className="vp-plan-field__label">Importe del plan</div>
                <div className="vp-plan-field__value">
                  {fmtMonto(planVista.plan?.montoTotalPlanificado, monedaVistaPlan)}
                </div>
              </div>
              <div className="vp-plan-field">
                <div className="vp-plan-field__label">Origen</div>
                <div className="vp-plan-field__value" data-testid="plan-origen">
                  {planVista.plan?.origen
                    ? `${ORIGEN_PLAN_LABEL[planVista.plan.origen] ?? planVista.plan.origen} (v${planVista.plan?.version})`
                    : TEXTO_OPERACION_HISTORICA}
                </div>
              </div>
              <div className="vp-plan-field">
                <div className="vp-plan-field__label">Vigencia</div>
                <div className="vp-plan-field__value">
                  {!planVista.esHistorico
                    ? "Vigente"
                    : planVista.plan?.esVigente
                      ? "Marcada como vigente (en revisión)"
                      : "Reemplazado"}
                </div>
              </div>
              <div className="vp-plan-field">
                <div className="vp-plan-field__label">Registrado</div>
                <div className="vp-plan-field__value">
                  {fmtFecha(planVista.plan?.createdAt)}
                  {planVista.plan?.createdBy ? ` · ${planVista.plan.createdBy}` : ""}
                </div>
              </div>
              {planVista.esHistorico && !planVista.plan?.esVigente ? (
                <div className="vp-plan-field">
                  <div className="vp-plan-field__label">Reemplazado el</div>
                  <div className="vp-plan-field__value">{fmtFecha(planVista.plan?.updateAt)}</div>
                </div>
              ) : null}
              {planVista.plan?.origen && planVista.plan.origen !== "INICIAL" ? (
                <div className="vp-plan-field" style={{ gridColumn: "1 / -1" }}>
                  <div className="vp-plan-field__label">Motivo</div>
                  <div className="vp-plan-field__value" data-testid="plan-motivo">
                    {planVista.plan.motivo ?? "—"}
                  </div>
                </div>
              ) : null}
              {correccionDeLaVersion ? (
                <div className="vp-plan-field" style={{ gridColumn: "1 / -1" }} data-testid="plan-correccion-monto">
                  <div className="vp-plan-field__label">Corrección de monto</div>
                  <div className="vp-plan-field__value">
                    Monto {fmtMonto(correccionDeLaVersion.montoAnterior, correccionDeLaVersion.moneda)} →{" "}
                    {fmtMonto(correccionDeLaVersion.montoNuevo, correccionDeLaVersion.moneda)} · seña{" "}
                    {senaNoDescontable
                      ? "no descontada (otra moneda)"
                      : fmtMonto(correccionDeLaVersion.senaConsiderada, correccionDeLaVersion.moneda)}{" "}
                    · v
                    {correccionDeLaVersion.versionAnterior} → v{correccionDeLaVersion.versionNueva}
                  </div>
                </div>
              ) : null}
              {planVista.plan?.descripcion ? (
                <div className="vp-plan-field" style={{ gridColumn: "1 / -1" }}>
                  <div className="vp-plan-field__label">Descripción</div>
                  <div className="vp-plan-field__value">{planVista.plan.descripcion}</div>
                </div>
              ) : null}
              {planVista.plan?.observaciones ? (
                <div className="vp-plan-field" style={{ gridColumn: "1 / -1" }}>
                  <div className="vp-plan-field__label">Observaciones</div>
                  <div className="vp-plan-field__value">{planVista.plan.observaciones}</div>
                </div>
              ) : null}
            </div>
          ) : (
            <div className="vp-empty vp-empty--plan">Ninguna versión seleccionada.</div>
          )}
        </div>
      ) : (
        <div className="vp-summary-card vp-plan-empty-card mb-4">
          <div className="vp-plan-empty-header">
            <h5 className="vp-section-title mb-0">Plan vigente</h5>
            {!modoConsultaCancelada ? (
              <Can permission={PERMISSIONS.SALE_EDIT}>
                <button
                  type="button"
                  className="vp-btn-crear-plan"
                  onClick={() => setShowFormPlan(true)}
                >
                  Crear plan
                </button>
              </Can>
            ) : null}
          </div>
          <div className="vp-empty vp-empty--plan">Esta venta no tiene plan de pago definido.</div>
        </div>
      )}

      {/* D. Cronograma de cuotas (según versión seleccionada) */}
      <div
        className={`vp-summary-card vp-section-block mb-4${planVista.esHistorico ? " vp-summary-card--historico" : ""}`}
      >
        <div className="vp-cronograma-header mb-3">
          <div className="vp-section-head">
            <h5 className="vp-section-title vp-section-title--with-icon mb-0">
              <CalendarRange className="vp-section-title__icon" size={18} strokeWidth={2} aria-hidden />
              Cronograma de cuotas
            </h5>
            {planVista.esHistorico ? (
              <p className="vp-cronograma-hint text-muted small mb-0">
                {planVista.plan?.esVigente
                  ? "Vista de consulta — financiación en revisión (sin acciones de cobro)."
                  : "Vista de consulta — versión reemplazada (sin acciones de cobro)."}
              </p>
            ) : null}
            {planVigente && modoConsultaCancelada && !planVista.esHistorico ? (
              <p className="vp-cronograma-hint text-muted small mb-0">
                Venta cancelada — solo consulta (sin registrar pagos ni aplicar recargos).
              </p>
            ) : null}
          </div>
          {mostrarAvisoCobrosRevision ? (
            <span className="vp-no-cuotas-msg text-muted">
              Financiación en revisión: no se pueden registrar pagos ni recargos.
            </span>
          ) : null}
          {mostrarAccionesCronograma && !financiacionEnRevision &&
            (cuotaHabilitada ? (
              <div className="vp-cronograma-cta">
                <div className="vp-cronograma-cta__context">
                  <span className="vp-cronograma-cta__label">Cuota habilitada para cobro</span>
                  <span className="vp-cronograma-cta__meta">
                    #{cuotaHabilitada.numeroCuota}
                    <span className="vp-cronograma-cta__sep">·</span>
                    {cuotaHabilitada.tipoCuota ?? "—"}
                    <span className="vp-cronograma-cta__sep">·</span>
                    {monedaVistaPlan}
                  </span>
                </div>
                <Can permission={PERMISSIONS.SALE_EDIT}>
                  <button
                    type="button"
                    className="vp-btn-crear-plan vp-btn-registrar-pago"
                    onClick={() => setShowFormPago(true)}
                  >
                    Registrar pago
                  </button>
                </Can>
              </div>
            ) : (
              <span className="vp-no-cuotas-msg text-muted">No hay cuotas pendientes para registrar pago</span>
            ))}
        </div>
        {planVista.cuotas.length > 0 ? (
          <div className="vp-table-wrap">
            <table className="vp-table">
              <thead>
                <tr>
                  <th>Nº</th>
                  <th>Tipo</th>
                  <th>Vencimiento</th>
                  <th className="vp-th-num vp-th-recargo">Recargo</th>
                  <th className="vp-th-num vp-th-exigible">Monto exigible</th>
                  <th className="vp-th-num vp-th-pagado">Pagado</th>
                  <th className="vp-th-num vp-th-saldo">Saldo</th>
                  <th>Estado</th>
                  {mostrarAccionesCronograma ? <th className="vp-th-acciones">Acciones</th> : null}
                </tr>
              </thead>
              <tbody>
                {planVista.cuotas.map((c) => {
                  const vencida = Boolean(c.estaVencida);
                  const habilitada =
                    mostrarAccionesCronograma && cuotaHabilitada && c.id === cuotaHabilitada.id;
                  const conRecargo = Number(c.montoRecargoManual) > 0;
                  const rowClass = [
                    vencida ? "vp-row--vencida" : "",
                    habilitada ? "vp-row--habilitada" : "",
                    conRecargo ? "vp-row--con-recargo" : "",
                  ]
                    .filter(Boolean)
                    .join(" ");
                  return (
                    <tr key={c.id} className={rowClass || undefined}>
                      <td>{c.numeroCuota}</td>
                      <td>{c.tipoCuota ?? "—"}</td>
                      <td>{fmtFechaVencimiento(c.fechaVencimiento)}</td>
                      <td className="vp-cell-num vp-cell-recargo">
                        {fmtMonto(c.montoRecargoManual ?? 0, monedaVistaPlan)}
                      </td>
                      <td className="vp-cell-num vp-cell-exigible">
                        {fmtMonto(c.montoTotalExigible ?? c.montoOriginal, monedaVistaPlan)}
                      </td>
                      <td className="vp-cell-num vp-cell-pagado">{fmtMonto(c.montoPagado, monedaVistaPlan)}</td>
                      <td className="vp-cell-num vp-cell-saldo-crono">
                        {fmtMonto(c.saldoPendiente, monedaVistaPlan)}
                      </td>
                      <td>
                        {vencida ? (
                          <span className="vp-badge-cuota vp-badge--vencida">VENCIDA</span>
                        ) : (
                          <span className={`vp-badge-cuota ${getCuotaBadgeClass(c.estadoCuota)}`}>
                            {c.estadoCuota ?? "—"}
                          </span>
                        )}
                      </td>
                      {mostrarAccionesCronograma ? (
                        <td className="vp-cell-acciones">
                          {puedeAplicarRecargoCuota(c) ? (
                            <Can permission={PERMISSIONS.SALE_EDIT}>
                              <button
                                type="button"
                                className="vp-btn-recargo"
                                onClick={() => {
                                  setCuotaRecargoSeleccionada(c);
                                  setShowRecargoModal(true);
                                }}
                              >
                                Aplicar recargo
                              </button>
                            </Can>
                          ) : (
                            <span className="vp-acciones-vacio" aria-label="Sin acciones disponibles" />
                          )}
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="vp-empty">No hay cuotas para mostrar.</div>
        )}
      </div>

      {/* E. Historial de pagos (global a la venta; no depende del plan seleccionado) */}
      <div className="vp-summary-card vp-section-block">
        <h5 className="vp-section-title vp-section-title--with-icon mb-0">
          <History className="vp-section-title__icon" size={18} strokeWidth={2} aria-hidden />
          Historial de pagos
        </h5>
        <p className="vp-section-subtitle">Historial total de pagos de la venta.</p>
        {pagos.length > 0 ? (
          <div className="vp-table-wrap">
            <table className="vp-table">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th className="vp-th-num">Monto</th>
                  <th>Medio</th>
                  <th>Cuota</th>
                  <th>Referencia</th>
                  <th>Observación</th>
                  <th>Registrado por</th>
                </tr>
              </thead>
              <tbody>
                {pagos.map((p) => (
                  <tr key={p.id}>
                    <td>{fmtFecha(p.fechaPago)}</td>
                    <td className="vp-cell-num">{fmtMonto(p.monto, monedaDePago(p))}</td>
                    <td>{p.medioPago ?? "—"}</td>
                    <td>{p.referenciaCuotaUi ?? "—"}</td>
                    <td>{p.referencia ?? "—"}</td>
                    <td>{p.observacion ?? "—"}</td>
                    <td>{p.registradoBy ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="vp-empty">No hay pagos registrados.</div>
        )}
      </div>

      {/* Modal flotante: Crear plan de pago */}
      {!planVigente && !revisionSinPlanVigente && !modoConsultaCancelada && (
        <PlanCrearForm
          open={showFormPlan}
          ventaId={parseInt(ventaId, 10)}
          montoVentaBloqueado={data?.planificacion?.montoVenta ?? data?.venta?.monto}
          saldoAPlanificarBloqueado={data?.planificacion?.saldoAPlanificar}
          montoSenaReserva={data?.planificacion?.montoSenaReserva}
          monedaSenaReserva={monedaSena ?? undefined}
          monedaResumen={monedaVenta ?? "ARS"}
          monedaVenta={data?.venta?.moneda}
          onSuccess={handlePlanCreado}
          onCancel={() => cerrarYActualizar(() => setShowFormPlan(false))}
        />
      )}

      {/* Modal flotante: Registrar pago */}
      {planVigente && cuotaHabilitada && (
        <PagoRegistrarCard
          open={showFormPago}
          ventaId={parseInt(ventaId, 10)}
          cuotaHabilitada={cuotaHabilitada}
          moneda={monedaPlan ?? monedaResumen}
          onSuccess={handlePagoRegistrado}
          onCancel={() => cerrarYActualizar(() => setShowFormPago(false))}
        />
      )}

      {planVigente && cuotaRecargoSeleccionada && (
        <RecargoAplicarCard
          key={cuotaRecargoSeleccionada.id}
          open={showRecargoModal}
          ventaId={parseInt(ventaId, 10)}
          cuota={cuotaRecargoSeleccionada}
          moneda={monedaPlan ?? monedaResumen}
          onSuccess={handleRecargoAplicado}
          onCancel={() =>
            cerrarYActualizar(() => {
              setShowRecargoModal(false);
              setCuotaRecargoSeleccionada(null);
            })
          }
        />
      )}

      {planVigente && showReemplazoModal && puedeMostrarReemplazoPlan && (
        <PlanCrearForm
          open
          ventaId={parseInt(ventaId, 10)}
          mode="reemplazo"
          reemplazoContext={{
            planId: planVigente.id,
            nombrePlanActual: planVigente.nombre,
            version: planVigente.version,
            tipoFinanciacion: planVigente.tipoFinanciacion,
            moneda: planVigente.moneda ?? "ARS",
            saldoPendienteReal: saldoReemplazo.importe,
            esCorreccion: esCorreccionPlan,
            origenesReemplazo: data?.planificacion?.origenesReemplazo,
            pagosRegistrados: pagosRegistradosVenta,
            recargosIncluidos: saldoReemplazo.recargosIncluidos,
          }}
          onSuccess={() => handlePlanReemplazado(esCorreccionPlan)}
          onCancel={() => cerrarYActualizar(() => setShowReemplazoModal(false))}
        />
      )}

      {planVigente && correccionMontoAbierta && (
        <PlanCrearForm
          open
          ventaId={parseInt(ventaId, 10)}
          mode="correccionMonto"
          correccionMontoContext={correccionMontoAbierta}
          onSuccess={handleMontoCorregido}
          onCancel={() => cerrarYActualizar(() => setCorreccionMontoAbierta(null))}
        />
      )}
    </div>
  );
}
