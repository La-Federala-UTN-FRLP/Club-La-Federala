// src/components/Pagos/PlanCrearForm.jsx
// Formulario para crear el plan inicial de pagos (Bloque 1 I3).
// Se abre como card/modal flotante bloqueante (cclf-overlay + cclf-card).

import { useEffect, useState, useRef, useMemo } from "react";
import { useForm, useFieldArray, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Trash2, Info } from "lucide-react";
import { corregirMontoVenta, createPlanPagoInicial, reemplazarPlanPago } from "../../lib/api/pagos";
import { toDateInputValue, fromDateInputToISO } from "../../utils/ventaDateUtils";
import { mapCorregirMontoError, mapPagoBackendError, mapReemplazarPlanPagoError } from "../../utils/pagoErrorMapper";
import { construirPayloadCorreccionMonto, construirPayloadReemplazo } from "./planReemplazoPayload";
import { fmtMonto } from "../../utils/pagoUtils";
import { senaEnOtraMoneda } from "../../utils/ventaState";
import { planPagoCreateSchema } from "../../lib/validations/planPagoCreate.schema.js";
import {
  TIPOS_FINANCIACION_OPTIONS,
  MONEDAS_OPTIONS,
  TIPOS_CUOTA_OPTIONS,
  CADENCIA_OPTIONS,
} from "../../lib/constants/pagos";
import {
  generateCuotasContado,
  generateCuotasFijas,
  generateCuotasAnticipo,
  cronogramaCuadra,
  CADENCIA_MESES,
} from "../../utils/cronogramaGenerator";
import { igualesImportes, sumarImportes, tieneHastaDosDecimales } from "../../utils/importes";
import NiceSelect from "../Base/NiceSelect.jsx";
import "../Cards/Base/cards.css";
import "../Table/TablaLotes/TablaLotes.css";
import "../../styles/venta-pagos.css";

/** Motivo de una versión nueva del plan (AI-063): mismo límite que el servidor. */
export const MOTIVO_MAX = 500;

export const TEXTO_CORRECCION_MONTO =
  "El monto de venta será corregido y se generará una nueva versión del plan. El plan anterior y sus condiciones permanecerán disponibles en el historial.";

const ORIGENES_REEMPLAZO = {
  CORRECCION: { label: "Corrección del plan", ayuda: "El plan se cargó mal; no cambia lo acordado con el comprador." },
  REFINANCIACION: { label: "Refinanciación", ayuda: "Cambian las condiciones de pago del saldo." },
};

const redondear2 = (n) => Math.round(n * 100) / 100;

/** Extrae el mensaje de error del cronograma (cuotas) desde el objeto errors */
const getCronogramaError = (err) => err?.cuotas?.root?.message || err?.cuotas?.message;

const emptyCuota = () => ({
  numeroCuota: "",
  tipoCuota: "",
  fechaVencimiento: "",
  montoOriginal: "",
  descripcion: "",
});

const getDefaultValues = () => {
  const fechaBase = toDateInputValue(new Date());
  return {
    nombre: "",
    tipoFinanciacion: "",
    moneda: "ARS",
    cantidadCuotas: "",
    montoTotalPlanificado: "",
    fechaInicio: fechaBase,
    montoAnticipo: "",
    observaciones: "",
    descripcion: "",
    primerVencimiento: fechaBase,
    cadencia: "mensual",
    cuotas: [emptyCuota()],
  };
};

export default function PlanCrearForm({
  ventaId,
  onSuccess,
  onCancel,
  open,
  mode = "crear",
  reemplazoContext = null,
  /**
   * Corrección de monto (AI-063). Lo fija la página al abrir el formulario: plan y monto esperados no
   * cambian mientras está abierto, aunque la vista se actualice.
   * { planId, nombrePlanActual, version, tipoFinanciacion, cantidadCuotas, moneda, montoActual, sena,
   *   capitalActual, senaSinDescontar }
   * `sena` es la que se descuenta del monto. Con la seña en otra moneda (AI-080) es 0,
   * `senaSinDescontar` ({ monto, moneda }) la muestra y el operador indica el importe del plan nuevo
   * (opción C); `capitalActual` es el total del plan vigente.
   */
  correccionMontoContext = null,
  montoVentaBloqueado = undefined,
  /** Base del cronograma (venta − seña) cuando hay reserva con seña; si no viene, se usa montoVentaBloqueado. */
  saldoAPlanificarBloqueado = undefined,
  montoSenaReserva = undefined,
  /** Moneda de la seña (AI-080). Si difiere de la de la venta, la seña no se descuenta. */
  monedaSenaReserva = undefined,
  monedaResumen = "ARS",
  /**
   * Moneda pactada de la venta (AI-067): la de su monto. El plan inicial tiene moneda propia
   * (AI-071, #430) y la propone por defecto; si se elige otra, el total no se controla contra la venta.
   */
  monedaVenta = undefined,
}) {
  const isReemplazo = mode === "reemplazo";
  const isCorreccionMonto = mode === "correccionMonto" && Boolean(correccionMontoContext);
  /** Reemplazo o corrección de monto: crean una versión nueva con origen y motivo (AI-063). */
  const isVersionNueva = isReemplazo || isCorreccionMonto;
  // R-14 (AI-063): sin pagos registrados en la venta, el reemplazo corrige un plan mal cargado. Con
  // pagos (también en versiones anteriores) es una refinanciación y se sigue llamando reemplazo.
  const isCorreccion = isReemplazo && Boolean(reemplazoContext?.esCorreccion);
  const accionReemplazo = isCorreccion ? "Corregir plan" : "Reemplazar plan";
  const formId = isCorreccionMonto ? "monto-corregir-form" : isReemplazo ? "plan-reemplazar-form" : "plan-crear-form";
  const origenesPermitidos =
    Array.isArray(reemplazoContext?.origenesReemplazo) && reemplazoContext.origenesReemplazo.length > 0
      ? reemplazoContext.origenesReemplazo
      : isCorreccion
        ? ["CORRECCION", "REFINANCIACION"]
        : ["REFINANCIACION"];
  const origenInicial = isCorreccion && origenesPermitidos.includes("CORRECCION") ? "CORRECCION" : "REFINANCIACION";
  const [origen, setOrigen] = useState(origenInicial);
  const [motivo, setMotivo] = useState("");
  const [montoNuevo, setMontoNuevo] = useState("");
  const [trazaErrors, setTrazaErrors] = useState({});
  const senaCorreccion = Number(correccionMontoContext?.sena) || 0;
  const senaSinDescontar = correccionMontoContext?.senaSinDescontar ?? null;
  const montoActualCorreccion = Number(correccionMontoContext?.montoActual);
  const montoNuevoNum = montoNuevo === "" ? NaN : Number(montoNuevo);
  const capitalNuevo = Number.isFinite(montoNuevoNum) ? redondear2(montoNuevoNum - senaCorreccion) : NaN;
  /**
   * AI-080, opción C (revisión del PR #459): con la seña en otra moneda el importe del plan nuevo no surge
   * de monto − seña (no hay tipo de cambio). Lo indica el operador; el servidor lo vuelve a validar.
   */
  const importeManual = isCorreccionMonto && Boolean(senaSinDescontar);
  const saldoReemplazo = reemplazoContext?.saldoPendienteReal;
  const monedaReemplazo = reemplazoContext?.moneda;

  const monedaCorreccion = correccionMontoContext?.moneda;
  /** Moneda de la venta, si se conoce. En el alta es la moneda propuesta para el plan (AI-071). */
  const monedaDeLaVenta = monedaVenta === "ARS" || monedaVenta === "USD" ? monedaVenta : null;
  const monedaPropuesta = !isVersionNueva ? monedaDeLaVenta : null;
  /** AI-080: la seña no se descuenta y el total del plan no se controla, cualquiera sea su moneda. */
  const senaNoDescontable = !isVersionNueva && senaEnOtraMoneda(montoSenaReserva, monedaSenaReserva, monedaDeLaVenta);
  const initialValues = useMemo(() => {
    const conMoneda = (v) => (monedaPropuesta ? { ...v, moneda: monedaPropuesta } : v);
    if (isCorreccionMonto) {
      return { ...getDefaultValues(), moneda: monedaCorreccion ?? "ARS", montoTotalPlanificado: "" };
    }
    if (isReemplazo && saldoReemplazo != null && monedaReemplazo) {
      const n = Number(saldoReemplazo);
      if (!Number.isNaN(n) && n > 0) {
        return {
          ...getDefaultValues(),
          moneda: monedaReemplazo,
          montoTotalPlanificado: n.toFixed(2),
        };
      }
    }
    // Sin base que controlar: el total se carga a mano (AI-080).
    if (senaNoDescontable) return conMoneda(getDefaultValues());
    if (!isReemplazo && saldoAPlanificarBloqueado != null) {
      const n = Number(saldoAPlanificarBloqueado);
      if (!Number.isNaN(n) && n > 0) {
        return conMoneda({
          ...getDefaultValues(),
          montoTotalPlanificado: n.toFixed(2),
        });
      }
    }
    if (!isReemplazo && montoVentaBloqueado != null) {
      const n = Number(montoVentaBloqueado);
      if (!Number.isNaN(n) && n > 0) {
        return conMoneda({
          ...getDefaultValues(),
          montoTotalPlanificado: n.toFixed(2),
        });
      }
    }
    return conMoneda(getDefaultValues());
  }, [isCorreccionMonto, monedaCorreccion, isReemplazo, saldoReemplazo, monedaReemplazo, montoVentaBloqueado, saldoAPlanificarBloqueado, monedaPropuesta, senaNoDescontable]);

  /** Saldo a planificar de la venta (venta − seña, o el monto si no viene), en la moneda de la venta. */
  const saldoVentaAPlanificar = useMemo(() => {
    if (isVersionNueva || senaNoDescontable) return null;
    if (saldoAPlanificarBloqueado != null) {
      const n = Number(saldoAPlanificarBloqueado);
      if (!Number.isNaN(n) && n > 0) return n;
    }
    if (montoVentaBloqueado != null) {
      const n = Number(montoVentaBloqueado);
      if (!Number.isNaN(n) && n > 0) return n;
    }
    return null;
  }, [isVersionNueva, senaNoDescontable, saldoAPlanificarBloqueado, montoVentaBloqueado]);

  const senaNum = Number(montoSenaReserva);
  const mostrarBloqueReserva =
    !isVersionNueva &&
    montoVentaBloqueado != null &&
    !Number.isNaN(Number(montoVentaBloqueado)) &&
    Number(montoVentaBloqueado) > 0;

  const {
    register,
    handleSubmit,
    control,
    formState: { errors },
    reset,
    setError,
    setValue,
    clearErrors,
    watch,
    getValues,
  } = useForm({
    resolver: zodResolver(planPagoCreateSchema),
    defaultValues: initialValues,
    mode: "onChange",
    reValidateMode: "onChange",
  });

  const { fields, append, remove, replace } = useFieldArray({
    control,
    name: "cuotas",
  });

  const [saving, setSaving] = useState(false);
  const [pendingRegenerarConfirm, setPendingRegenerarConfirm] = useState(false);
  const cronogramaErrorRef = useRef(null);

  useEffect(() => {
    if (!open) {
      setPendingRegenerarConfirm(false);
      return;
    }
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prev;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    reset(initialValues);
  }, [open, reset, initialValues]);

  // Origen, motivo y monto nuevo se piden de nuevo cada vez que se abre el formulario.
  useEffect(() => {
    if (!open) return;
    setOrigen(origenInicial);
    setMotivo("");
    setMontoNuevo("");
    setTrazaErrors({});
  }, [open, origenInicial]);

  const handleMontoNuevoChange = (e) => {
    const valor = e.target.value;
    setMontoNuevo(valor);
    setTrazaErrors((prev) => ({ ...prev, montoNuevo: undefined }));
    // Con importe manual (opción C) el monto nuevo no fija el importe del plan: lo carga el operador.
    if (importeManual) return;
    const n = valor === "" ? NaN : Number(valor);
    const capital = Number.isFinite(n) ? redondear2(n - senaCorreccion) : NaN;
    // El cronograma se arma sobre el capital corregido (monto nuevo − seña); lo confirma el servidor.
    setValue("montoTotalPlanificado", Number.isFinite(capital) && capital > 0 ? capital.toFixed(2) : "", {
      shouldValidate: false,
    });
  };

  /** Opción C: importe del plan nuevo, en la moneda de la venta, positivo y sin superar el monto nuevo. */
  const validarImporteManual = () => {
    const importe = Number(getValues("montoTotalPlanificado"));
    if (!Number.isFinite(importe) || importe <= 0) return "Indicá el importe del nuevo plan";
    if (!tieneHastaDosDecimales(importe)) return "El monto admite hasta dos decimales";
    if (Number.isFinite(montoNuevoNum) && importe > montoNuevoNum) {
      return "El importe del nuevo plan no puede superar el monto nuevo de la venta";
    }
    return null;
  };

  /** Validación local de lo que no está en el esquema del cronograma; el servidor vuelve a validar. */
  const validarTrazabilidad = () => {
    const errores = {};
    const motivoLimpio = motivo.trim();
    if (!motivoLimpio) errores.motivo = "El motivo es obligatorio: indicá por qué se crea la nueva versión del plan";
    else if (motivoLimpio.length > MOTIVO_MAX) errores.motivo = `El motivo no puede superar los ${MOTIVO_MAX} caracteres`;
    if (isReemplazo && !origenesPermitidos.includes(origen)) errores.origen = "Elegí si es una corrección o una refinanciación";
    if (isCorreccionMonto) {
      if (!Number.isFinite(montoNuevoNum) || montoNuevoNum <= 0) errores.montoNuevo = "Ingresá el monto correcto de la venta";
      else if (!tieneHastaDosDecimales(montoNuevoNum)) errores.montoNuevo = "El monto admite hasta dos decimales";
      else if (igualesImportes(montoNuevoNum, montoActualCorreccion)) errores.montoNuevo = "El monto nuevo es igual al actual";
      else if (!(capitalNuevo > 0)) errores.montoNuevo = "El monto nuevo debe ser mayor que la seña de la reserva";
    }
    const errorImporte = importeManual ? validarImporteManual() : null;
    if (errorImporte) setError("montoTotalPlanificado", { type: "manual", message: errorImporte });
    setTrazaErrors(errores);
    return Object.keys(errores).length === 0 && !errorImporte;
  };

  const formValues = watch();
  const tipoFinanciacion = formValues.tipoFinanciacion;

  // AI-071 (#430): en el alta, el total del plan se controla contra la venta solo si el plan está en su
  // moneda. Si la venta no informa moneda, se conserva el control (comportamiento anterior).
  const monedaPlanElegida = formValues.moneda;
  const planEnOtraMoneda =
    !isVersionNueva && monedaDeLaVenta != null && monedaPlanElegida != null && monedaPlanElegida !== monedaDeLaVenta;
  /** Plan sin control contra el monto de la venta: el plan (#430) o la seña (AI-080) están en otra moneda. */
  const planSinControl = planEnOtraMoneda || senaNoDescontable;
  /** Base numérica para generar cronograma y payload (I8 2B: saldo a planificar si aplica). */
  const baseMontoPlanificacion = planSinControl ? null : saldoVentaAPlanificar;
  const montoPlanReadonly = (isVersionNueva && !importeManual) || (!isReemplazo && baseMontoPlanificacion != null);
  /** Moneda de los importes de la venta: nunca la del plan. La seña usa la suya, si se conoce (AI-080). */
  const monedaImportesVenta = monedaDeLaVenta ?? monedaResumen;

  /**
   * Cambio de moneda del plan en el alta: los números cargados estaban pensados en la moneda anterior y
   * no se reinterpretan. Con la moneda de la venta el total vuelve a ser venta − seña (bloqueado); con
   * otra, queda vacío para cargarlo. Las cuotas generadas se descartan.
   */
  const handleMonedaPlanChange = (nueva, onChange) => {
    if (nueva === formValues.moneda) return;
    onChange(nueva);
    const vuelveAMonedaVenta = monedaDeLaVenta == null || nueva === monedaDeLaVenta;
    setValue(
      "montoTotalPlanificado",
      vuelveAMonedaVenta && saldoVentaAPlanificar != null ? saldoVentaAPlanificar.toFixed(2) : "",
      { shouldValidate: false }
    );
    setValue("montoAnticipo", "");
    // setValue (y no replace) para no disparar la validación del cronograma: recién se cambió la
    // moneda y todavía no hay cuotas, así que no corresponde mostrar "las cuotas no suman el total".
    setValue("cuotas", [emptyCuota()], { shouldValidate: false });
    setPendingRegenerarConfirm(false);
    clearErrors();
  };

  useEffect(() => {
    if (tipoFinanciacion === "CONTADO") {
      setValue("cantidadCuotas", 1);
      setValue("montoAnticipo", "");
    } else if (tipoFinanciacion === "PERSONALIZADO") {
      setValue("cantidadCuotas", fields.length);
    }
  }, [tipoFinanciacion, fields.length, setValue]);

  const cronogramaErrorMsg = getCronogramaError(errors);
  useEffect(() => {
    if (cronogramaErrorMsg && cronogramaErrorRef.current) {
      cronogramaErrorRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }, [cronogramaErrorMsg]);

  const showConfigGeneracion = tipoFinanciacion && tipoFinanciacion !== "PERSONALIZADO";
  const isContado = tipoFinanciacion === "CONTADO";
  const isAnticipoCuotas = tipoFinanciacion === "ANTICIPO_CUOTAS";
  const cantidadCuotasNum = parseInt(formValues.cantidadCuotas, 10);
  const cantidadCuotasTarget =
    isContado
      ? 1
      : !formValues.cantidadCuotas ||
        Number.isNaN(cantidadCuotasNum) ||
        cantidadCuotasNum <= 0
      ? null
      : cantidadCuotasNum;

  const ejecutarGeneracion = () => {
    setPendingRegenerarConfirm(false);
    clearErrors();
    const cantidadCuotas = parseInt(formValues.cantidadCuotas, 10);
    const montoTotalPlanificado =
      baseMontoPlanificacion != null
        ? baseMontoPlanificacion
        : parseFloat(formValues.montoTotalPlanificado);
    const montoAnticipo = parseFloat(formValues.montoAnticipo) || 0;
    const primerVencimiento = (formValues.primerVencimiento || "").trim();
    const cadencia = formValues.cadencia || "mensual";
    const fechaInicio = (formValues.fechaInicio || "").trim();

    const errores = [];
    if (Number.isNaN(montoTotalPlanificado) || montoTotalPlanificado <= 0) {
      setError("montoTotalPlanificado", { type: "manual", message: "El monto debe ser mayor a 0" });
      errores.push("montoTotalPlanificado");
    }
    if (!fechaInicio || Number.isNaN(new Date(`${fechaInicio}T12:00:00`).getTime())) {
      setError("fechaInicio", { type: "manual", message: "La fecha de inicio es obligatoria" });
      errores.push("fechaInicio");
    }
    if (!primerVencimiento || Number.isNaN(new Date(`${primerVencimiento}T12:00:00`).getTime())) {
      setError("primerVencimiento", { type: "manual", message: "El primer vencimiento es obligatorio" });
      errores.push("primerVencimiento");
    }
    if (!isContado) {
      if (!formValues.cantidadCuotas || Number.isNaN(cantidadCuotas) || cantidadCuotas <= 0) {
        setError("cantidadCuotas", { type: "manual", message: "La cantidad de cuotas debe ser un número positivo" });
        errores.push("cantidadCuotas");
      }
      if (!cadencia || !Object.keys(CADENCIA_MESES).includes(cadencia)) {
        setError("cadencia", { type: "manual", message: "La cadencia es obligatoria" });
        errores.push("cadencia");
      }
    }
    if (isAnticipoCuotas && (Number.isNaN(montoAnticipo) || montoAnticipo <= 0)) {
      setError("montoAnticipo", { type: "manual", message: "Para Anticipo + cuotas, el anticipo es obligatorio y debe ser mayor a 0" });
      errores.push("montoAnticipo");
    }
    if (errores.length > 0) return;

    let cuotas = [];
    if (isContado) {
      cuotas = generateCuotasContado(montoTotalPlanificado, primerVencimiento);
      setValue("cantidadCuotas", 1);
    } else {
      const montoFinanciado = sumarImportes(montoTotalPlanificado, -montoAnticipo);
      cuotas = isAnticipoCuotas
        ? generateCuotasAnticipo(montoAnticipo, cantidadCuotas, montoFinanciado, primerVencimiento, cadencia)
        : generateCuotasFijas(cantidadCuotas, montoFinanciado, primerVencimiento, cadencia);
      // #401 (G3): si el reparto generado deja cuotas en 0 o no suma el capital, no se carga. Se distingue el
      // capital que no alcanza para un centavo por cuota (imposible) del límite del reparto automático
      // (resto en la última cuota), que puede fallar aunque exista un reparto válido.
      const generadas = isAnticipoCuotas ? cuotas.slice(1) : cuotas;
      if (generadas.length > 0 && !cronogramaCuadra(generadas.map((c) => c.montoOriginal), montoFinanciado)) {
        const capitalInsuficiente = Math.round(montoFinanciado * 100) < generadas.length;
        setError("cantidadCuotas", {
          type: "manual",
          message: capitalInsuficiente
            ? `${fmtMonto(montoFinanciado, formValues.moneda)} no alcanza para asignar al menos un centavo a cada una de las ${generadas.length} cuotas. Indicá menos cuotas.`
            : "No se pudo generar una distribución automática válida. Indicá menos cuotas o ajustá los importes si el tipo de plan lo permite.",
        });
        return;
      }
    }
    replace(cuotas);
  };

  const handleGenerarCronograma = () => {
    const cuotas = formValues.cuotas ?? [];
    const hayCuotasCargadas = cuotas.length > 1 || cuotas.some((c) => (c?.montoOriginal && parseFloat(c.montoOriginal) > 0) || (c?.fechaVencimiento && String(c.fechaVencimiento).trim()));
    if (hayCuotasCargadas) {
      setPendingRegenerarConfirm(true);
      return;
    }
    ejecutarGeneracion();
  };

  const handleConfirmarRegenerar = () => {
    ejecutarGeneracion();
  };

  const handleAppendCuota = () => {
    const nuevaCantidad = fields.length + 1;
    setValue("cantidadCuotas", nuevaCantidad);
    append(emptyCuota());
  };

  const handleRemoveCuota = (i) => {
    if (fields.length <= 1) return;
    setValue("cantidadCuotas", fields.length - 1);
    remove(i);
  };

  const handleCancel = () => {
    setPendingRegenerarConfirm(false);
    setTrazaErrors({});
    reset(getDefaultValues());
    onCancel?.();
  };

  const onInvalid = (validationErrors) => {
    // Motivo, origen y monto nuevo no están en el esquema del cronograma: se informan junto con el resto.
    if (isVersionNueva) validarTrazabilidad();
    const msg = getCronogramaError(validationErrors);
    if (msg) {
      setError("cuotas.root", { type: "manual", message: msg });
      if (cronogramaErrorRef.current) {
        cronogramaErrorRef.current.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    }
  };

  const onSubmit = async (data) => {
    clearErrors();
    if (isVersionNueva && !validarTrazabilidad()) return;
    if (!isVersionNueva && baseMontoPlanificacion != null) {
      const target = baseMontoPlanificacion;
      const mp = Number(data.montoTotalPlanificado);
      // #401 (AI-064): el total del plan es exactamente el saldo a planificar, sin tolerancia.
      if (!Number.isNaN(target) && target > 0 && !igualesImportes(mp, target)) {
        setError("montoTotalPlanificado", {
          type: "manual",
          message:
            senaNum > 0
              ? "El monto total del plan debe coincidir con el saldo a planificar (venta − seña)"
              : "El monto total debe coincidir con el monto de la venta",
        });
        return;
      }
    }
    setSaving(true);

    try {
      const cuotasPayload = data.cuotas.map((c) => ({
        numeroCuota: Number(c.numeroCuota),
        tipoCuota: c.tipoCuota,
        fechaVencimiento: fromDateInputToISO(c.fechaVencimiento),
        montoOriginal: Number(c.montoOriginal),
        ...(c.descripcion?.trim() ? { descripcion: c.descripcion.trim() } : {}),
      }));

      if (isCorreccionMonto) {
        const payload = construirPayloadCorreccionMonto(
          data,
          cuotasPayload,
          {
            montoEsperado: correccionMontoContext.montoActual,
            planVigenteEsperadoId: correccionMontoContext.planId,
            montoNuevo: montoNuevoNum,
            motivo,
            ...(importeManual ? { montoTotalPlanificado: Number(data.montoTotalPlanificado) } : {}),
          },
          fromDateInputToISO
        );
        await corregirMontoVenta(ventaId, payload);
      } else if (isReemplazo) {
        const payload = construirPayloadReemplazo(
          data,
          cuotasPayload,
          reemplazoContext?.planId,
          fromDateInputToISO,
          { origen, motivo }
        );
        await reemplazarPlanPago(ventaId, payload);
      } else {
        const montoTotalPlanificadoNum =
          baseMontoPlanificacion != null
            ? baseMontoPlanificacion
            : Number(data.montoTotalPlanificado);
        const payload = {
          nombre: String(data.nombre).trim(),
          tipoFinanciacion: data.tipoFinanciacion,
          moneda: data.moneda,
          cantidadCuotas: Number(data.cantidadCuotas),
          montoTotalPlanificado: montoTotalPlanificadoNum,
          fechaInicio: fromDateInputToISO(data.fechaInicio),
          cuotas: cuotasPayload,
        };
        if (data.montoAnticipo !== undefined && data.montoAnticipo !== "") {
          payload.montoAnticipo = Number(data.montoAnticipo);
        }
        if (data.observaciones?.trim()) {
          payload.observaciones = data.observaciones.trim();
        }
        if (data.descripcion?.trim()) {
          payload.descripcion = data.descripcion.trim();
        }
        await createPlanPagoInicial(ventaId, payload);
      }
      await Promise.resolve(onSuccess?.());
    } catch (err) {
      const { fieldErrors, generalMessage } = isCorreccionMonto
        ? mapCorregirMontoError(err)
        : isReemplazo
        ? mapReemplazarPlanPagoError(err)
        : mapPagoBackendError(err, { defaultMessage: "Error al crear el plan de pago" });
      const erroresTraza = {};
      Object.entries(fieldErrors).forEach(([field, message]) => {
        if (["motivo", "origen", "montoNuevo", "montoEsperado"].includes(field)) {
          erroresTraza[field === "montoEsperado" ? "montoNuevo" : field] = message;
        } else {
          setError(field, { type: "manual", message });
        }
      });
      if (Object.keys(erroresTraza).length > 0) setTrazaErrors(erroresTraza);
      if (generalMessage) {
        setError("root", { type: "manual", message: generalMessage });
      }
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <div className="cclf-overlay" onClick={!saving ? handleCancel : undefined}>
      {/* vp-plan-form-card: rótulos sin recorte en este modal (#430). */}
      <div className="cclf-card vp-plan-form-card" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="cclf-card__header">
          <div>
            <h2 className="cclf-card__title">
              {isCorreccionMonto
                ? "Corregir monto de la venta"
                : isReemplazo
                ? `${accionReemplazo} de pago`
                : "Crear plan de pago"}
            </h2>
            <p className="vp-plan-form__subtitle-modal">
              {isCorreccionMonto
                ? TEXTO_CORRECCION_MONTO
                : isCorreccion
                ? "Armá el cronograma correcto sobre el mismo saldo; el plan actual quedará en historial."
                : isReemplazo
                ? "Armá el nuevo cronograma sobre el saldo pendiente real; el plan actual quedará en historial."
                : "Definí la financiación inicial de la venta"}
            </p>
          </div>
          <div className="cclf-card__actions">
            <button
              type="button"
              className="cclf-btn-close"
              onClick={handleCancel}
              aria-label="Cerrar"
              disabled={saving}
            >
              <span className="cclf-btn-close__x">&times;</span>
            </button>
          </div>
        </div>

        {/* Body con scroll interno y footer sticky */}
        <div className="cclf-card__body vp-plan-form__body">
          <div className="vp-plan-form__scroll">
            <form onSubmit={handleSubmit(onSubmit, onInvalid)} id={formId}>
              {errors.root && (
                <div className="alert alert-danger mb-3" role="alert">
                  {errors.root.message}
                </div>
              )}

              {isReemplazo && reemplazoContext ? (
                <div className="vp-plan-form__section vp-plan-form__reemplazo-context">
                  <h6 className="vp-plan-form__subtitle">
                    {isCorreccion ? "Plan que se corrige" : "Plan que se reemplaza"}
                  </h6>
                  <p className="vp-plan-form__reemplazo-nota text-muted small mb-3">
                    El plan actual pasará a estado histórico (reemplazado) con sus cuotas, vencimientos, recargos y
                    pagos. Solo las cuotas nuevas quedarán vigentes. El saldo no se puede cambiar: incluye los recargos
                    aplicados y descuenta los pagos ya registrados.
                  </p>
                  <div className="venta-grid" style={{ "--sale-label-w": "220px" }}>
                    <div className="venta-col">
                      <div className="fieldRow">
                        <div className="field-row">
                          <div className="field-label">Nombre del plan vigente</div>
                          <div className="field-value is-readonly">{reemplazoContext.nombrePlanActual}</div>
                        </div>
                      </div>
                      <div className="fieldRow">
                        <div className="field-row">
                          <div className="field-label">Versión actual</div>
                          <div className="field-value is-readonly">{reemplazoContext.version}</div>
                        </div>
                      </div>
                    </div>
                    <div className="venta-col">
                      <div className="fieldRow">
                        <div className="field-row">
                          <div className="field-label">Tipo de financiación actual</div>
                          <div className="field-value is-readonly">
                            {reemplazoContext.tipoFinanciacion ?? "—"}
                          </div>
                        </div>
                      </div>
                      <div className="fieldRow">
                        <div className="field-row">
                          <div className="field-label">Moneda del plan</div>
                          <div className="field-value is-readonly">{reemplazoContext.moneda}</div>
                        </div>
                      </div>
                    </div>
                    <div className="venta-col venta-col--span-all">
                      <div className="fieldRow">
                        <div className="field-row">
                          <div className="field-label">Saldo pendiente real (base del nuevo plan)</div>
                          <div className="field-value is-readonly">
                            {fmtMonto(reemplazoContext.saldoPendienteReal, reemplazoContext.moneda)}
                          </div>
                        </div>
                      </div>
                      {reemplazoContext.pagosRegistrados != null ? (
                        <div className="fieldRow">
                          <div className="field-row">
                            <div className="field-label">Pagos ya registrados (no se refinancian)</div>
                            <div className="field-value is-readonly">
                              {fmtMonto(reemplazoContext.pagosRegistrados, reemplazoContext.moneda)}
                            </div>
                          </div>
                        </div>
                      ) : null}
                      {reemplazoContext.recargosIncluidos != null ? (
                        <div className="fieldRow">
                          <div className="field-row">
                            <div className="field-label">Recargos incluidos en el saldo</div>
                            <div className="field-value is-readonly">
                              {fmtMonto(reemplazoContext.recargosIncluidos, reemplazoContext.moneda)}
                            </div>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}

              {isCorreccionMonto ? (
                <div className="vp-plan-form__section vp-plan-form__reemplazo-context">
                  <h6 className="vp-plan-form__subtitle">Monto de la venta</h6>
                  <p className="vp-plan-form__reemplazo-nota text-muted small mb-3" role="note">
                    {TEXTO_CORRECCION_MONTO} Solo se puede corregir el monto de una venta iniciada, sin pagos ni recargos.
                    La reserva (oferta, seña y cliente) no se modifica.
                  </p>
                  {importeManual ? (
                    <div className="alert alert-warning py-2 px-3 small mb-3" role="note" data-testid="aviso-importe-manual">
                      La seña está en {senaSinDescontar.moneda} y la venta en {correccionMontoContext.moneda}. No hay tipo de
                      cambio: el sistema no calcula el nuevo plan. Indicá su importe en {correccionMontoContext.moneda}, como
                      máximo el monto nuevo. La seña no se descuenta ni se suma a lo pagado.
                    </div>
                  ) : null}
                  <div className="venta-grid" style={{ "--sale-label-w": "220px" }}>
                    <div className="venta-col">
                      <div className="fieldRow">
                        <div className="field-row">
                          <div className="field-label">Monto anterior</div>
                          <div className="field-value is-readonly" data-testid="correccion-monto-anterior">
                            {fmtMonto(correccionMontoContext.montoActual, correccionMontoContext.moneda)}
                          </div>
                        </div>
                      </div>
                      <div className={`fieldRow ${trazaErrors.montoNuevo ? "hasError" : ""}`}>
                        <div className="field-row">
                          <label className="field-label" htmlFor="correccion-monto-nuevo">Monto nuevo *</label>
                          <div className="field-value p0">
                            <input
                              id="correccion-monto-nuevo"
                              type="number"
                              min="0"
                              step="any"
                              inputMode="decimal"
                              className={`field-input vp-input-monto ${trazaErrors.montoNuevo ? "is-invalid" : ""}`}
                              onWheel={(e) => e.currentTarget.blur()}
                              value={montoNuevo}
                              onChange={handleMontoNuevoChange}
                              placeholder="0"
                            />
                          </div>
                        </div>
                        {trazaErrors.montoNuevo ? <div className="fieldError">{trazaErrors.montoNuevo}</div> : null}
                      </div>
                      <div className="fieldRow">
                        <div className="field-row">
                          <div className="field-label">Seña (reserva)</div>
                          <div className="field-value is-readonly" data-testid="correccion-sena">
                            {senaSinDescontar
                              ? `${fmtMonto(senaSinDescontar.monto, senaSinDescontar.moneda)} (no se descuenta)`
                              : fmtMonto(senaCorreccion, correccionMontoContext.moneda)}
                          </div>
                        </div>
                      </div>
                    </div>
                    <div className="venta-col">
                      <div className="fieldRow">
                        <div className="field-row">
                          <div className="field-label">{importeManual ? "Importe del plan vigente" : "Capital anterior"}</div>
                          <div className="field-value is-readonly" data-testid="correccion-capital-anterior">
                            {fmtMonto(
                              correccionMontoContext.capitalActual ?? redondear2(montoActualCorreccion - senaCorreccion),
                              correccionMontoContext.moneda
                            )}
                          </div>
                        </div>
                      </div>
                      {importeManual ? (
                        <>
                          {/* Opción C: el importe base lo carga el operador abajo; la corrección exige que la venta
                              no tenga pagos, así que el saldo pendiente del plan nuevo es ese mismo importe. */}
                          <div className="fieldRow">
                            <div className="field-row">
                              <div className="field-label">Importe del nuevo plan</div>
                              <div className="field-value is-readonly" data-testid="correccion-capital-nuevo">
                                {Number(formValues.montoTotalPlanificado) > 0
                                  ? fmtMonto(formValues.montoTotalPlanificado, correccionMontoContext.moneda)
                                  : "Lo indicás en el plan, abajo"}
                              </div>
                            </div>
                          </div>
                          <div className="fieldRow">
                            <div className="field-row">
                              <div className="field-label">Pagos registrados</div>
                              <div className="field-value is-readonly">Ninguno</div>
                            </div>
                          </div>
                          <div className="fieldRow">
                            <div className="field-row">
                              <div className="field-label">Saldo pendiente tras la corrección</div>
                              <div className="field-value is-readonly" data-testid="correccion-saldo-nuevo">
                                {Number(formValues.montoTotalPlanificado) > 0
                                  ? fmtMonto(formValues.montoTotalPlanificado, correccionMontoContext.moneda)
                                  : "—"}
                              </div>
                            </div>
                          </div>
                        </>
                      ) : (
                        <div className="fieldRow">
                          <div className="field-row">
                            <div className="field-label">Capital nuevo (monto nuevo − seña)</div>
                            <div className="field-value is-readonly" data-testid="correccion-capital-nuevo">
                              {capitalNuevo > 0 ? fmtMonto(capitalNuevo, correccionMontoContext.moneda) : "—"}
                            </div>
                          </div>
                        </div>
                      )}
                      <div className="fieldRow">
                        <div className="field-row">
                          <div className="field-label">Plan vigente</div>
                          <div className="field-value is-readonly">
                            {correccionMontoContext.nombrePlanActual} · v{correccionMontoContext.version} ·{" "}
                            {correccionMontoContext.cantidadCuotas} cuota(s) · {correccionMontoContext.moneda}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}

              {isVersionNueva ? (
                <div className="vp-plan-form__section">
                  <h6 className="vp-plan-form__subtitle">Motivo de la nueva versión</h6>
                  {isReemplazo ? (
                    <div className={`fieldRow ${trazaErrors.origen ? "hasError" : ""}`}>
                      <fieldset className="vp-plan-form__origen" aria-label="Tipo de operación">
                        {origenesPermitidos.map((o) => (
                          <label key={o} className="d-block mb-1">
                            <input
                              type="radio"
                              name="origen"
                              value={o}
                              checked={origen === o}
                              onChange={() => {
                                setOrigen(o);
                                setTrazaErrors((prev) => ({ ...prev, origen: undefined }));
                              }}
                            />{" "}
                            <strong>{ORIGENES_REEMPLAZO[o]?.label ?? o}</strong>
                            <span className="text-muted small"> — {ORIGENES_REEMPLAZO[o]?.ayuda}</span>
                          </label>
                        ))}
                        {!origenesPermitidos.includes("CORRECCION") ? (
                          <p className="text-muted small mb-0">
                            La venta tiene pagos registrados: la nueva versión es una refinanciación.
                          </p>
                        ) : null}
                      </fieldset>
                      {trazaErrors.origen ? <div className="fieldError">{trazaErrors.origen}</div> : null}
                    </div>
                  ) : null}
                  <div className={`fieldRow ${trazaErrors.motivo ? "hasError" : ""}`}>
                    <div className="field-row">
                      <label className="field-label" htmlFor="version-plan-motivo">Motivo *</label>
                      <div className="field-value p0">
                        <textarea
                          id="version-plan-motivo"
                          className={`field-input ${trazaErrors.motivo ? "is-invalid" : ""}`}
                          rows={2}
                          maxLength={MOTIVO_MAX}
                          value={motivo}
                          onChange={(e) => {
                            setMotivo(e.target.value);
                            setTrazaErrors((prev) => ({ ...prev, motivo: undefined }));
                          }}
                          placeholder="Ej.: las cuotas se cargaron con un vencimiento equivocado"
                        />
                      </div>
                    </div>
                    {trazaErrors.motivo ? <div className="fieldError">{trazaErrors.motivo}</div> : null}
                  </div>
                </div>
              ) : null}

              {!isVersionNueva && mostrarBloqueReserva ? (
                <div className="vp-plan-form__section vp-plan-form__reemplazo-context">
                  <h6 className="vp-plan-form__subtitle">Montos de la venta</h6>
                  {planSinControl ? (
                    <div className="alert alert-warning py-2 px-3 small mb-3" role="note" data-testid="aviso-moneda-plan">
                      {planEnOtraMoneda ? (
                        <div>
                          El plan está en {monedaPlanElegida} y la venta en {monedaDeLaVenta}. No hay tipo de cambio: el
                          total del plan no se controla contra el monto de la venta.
                        </div>
                      ) : null}
                      {senaNoDescontable ? (
                        <div>
                          La seña está en {monedaSenaReserva} y la venta en {monedaDeLaVenta}. No hay tipo de cambio: la
                          seña no se descuenta y el total del plan no se controla contra el monto de la venta.
                        </div>
                      ) : null}
                    </div>
                  ) : (
                    <p className="vp-plan-form__reemplazo-nota text-muted small mb-3">
                      El cronograma debe cerrar contra el saldo a planificar (lo pendiente de cobrar por el plan; la seña no forma parte del cronograma).
                    </p>
                  )}
                  <div className="venta-grid" style={{ "--sale-label-w": "220px" }}>
                    <div className="venta-col venta-col--span-all">
                      {/* El monto en la moneda de la venta y la seña en la suya, aunque el plan esté en otra (#430, AI-080). */}
                      <div className="fieldRow">
                        <div className="field-row">
                          <div className="field-label">Monto total de la venta</div>
                          <div className="field-value is-readonly" data-testid="plan-monto-venta">
                            {fmtMonto(montoVentaBloqueado, monedaImportesVenta)}
                          </div>
                        </div>
                      </div>
                      {senaNum > 0 ? (
                        <div className="fieldRow">
                          <div className="field-row">
                            <div className="field-label">Seña ya pagada (reserva)</div>
                            <div className="field-value is-readonly" data-testid="plan-sena-venta">
                              {fmtMonto(montoSenaReserva, monedaSenaReserva ?? monedaImportesVenta)}
                            </div>
                          </div>
                        </div>
                      ) : null}
                      <div className="fieldRow">
                        <div className="field-row">
                          <div className="field-label" title="Base del cronograma: monto de la venta menos la seña">
                            Saldo a planificar
                          </div>
                          <div className="field-value is-readonly" data-testid="plan-saldo-a-planificar">
                            {planSinControl ? (
                              <span className="text-muted">
                                {senaNoDescontable ? "No aplica (seña en otra moneda)" : "No aplica (otra moneda)"}
                              </span>
                            ) : (
                              <strong>
                                {fmtMonto(saldoAPlanificarBloqueado ?? montoVentaBloqueado, monedaImportesVenta)}
                              </strong>
                            )}
                          </div>
                        </div>
                        {!planSinControl ? (
                          <div className="fieldHint">Base del cronograma: monto de la venta menos la seña.</div>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </div>
              ) : null}

              {/* A. Datos generales */}
              <div className="vp-plan-form__section">
                <h6 className="vp-plan-form__subtitle">Datos generales</h6>
                <div className="venta-grid" style={{ "--sale-label-w": "200px" }}>
                  <div className="venta-col">
                    <div className={`fieldRow ${errors.nombre ? "hasError" : ""}`}>
                      <div className="field-row">
                        <div className="field-label">Nombre *</div>
                        <div className="field-value p0">
                          <input
                            className={`field-input ${errors.nombre ? "is-invalid" : ""}`}
                            {...register("nombre")}
                            placeholder="Ej: Plan estándar"
                          />
                        </div>
                      </div>
                      {errors.nombre && (
                        <div className="fieldError">{errors.nombre.message}</div>
                      )}
                    </div>

                    <div className={`fieldRow ${errors.tipoFinanciacion ? "hasError" : ""}`}>
                      <div className="field-row">
                        <div className="field-label">Tipo financiación *</div>
                        <div className="field-value p0">
                          <Controller
                            name="tipoFinanciacion"
                            control={control}
                            render={({ field: { onChange, value } }) => (
                              <NiceSelect
                                value={value ?? ""}
                                options={TIPOS_FINANCIACION_OPTIONS}
                                placeholder="Seleccionar"
                                showPlaceholderOption
                                usePortal
                                onChange={onChange}
                              />
                            )}
                          />
                        </div>
                      </div>
                      {errors.tipoFinanciacion && (
                        <div className="fieldError">
                          {errors.tipoFinanciacion.message}
                        </div>
                      )}
                    </div>

                    <div className={`fieldRow ${errors.moneda ? "hasError" : ""}`}>
                      <div className="field-row">
                        <div className="field-label" title="Moneda *">
                          Moneda *
                        </div>
                        {/* AI-071: elegible al crear el plan inicial (por defecto, la de la venta). En
                            reemplazo y corrección es la del plan vigente y no se cambia. */}
                        {isVersionNueva ? (
                          <div className="field-value is-readonly" title="Moneda del plan vigente">
                            <input type="hidden" {...register("moneda")} />
                            {formValues.moneda ?? monedaReemplazo ?? monedaCorreccion ?? "—"}
                          </div>
                        ) : (
                          <div className="field-value p0" data-testid="plan-moneda-selector">
                            <Controller
                              name="moneda"
                              control={control}
                              render={({ field: { onChange, value } }) => (
                                <NiceSelect
                                  value={value ?? ""}
                                  options={MONEDAS_OPTIONS}
                                  placeholder="Moneda"
                                  usePortal
                                  onChange={(nueva) => handleMonedaPlanChange(nueva, onChange)}
                                />
                              )}
                            />
                          </div>
                        )}
                      </div>
                      {errors.moneda && (
                        <div className="fieldError">{errors.moneda.message}</div>
                      )}
                    </div>

                    {!isContado && (
                      <div className={`fieldRow ${errors.cantidadCuotas ? "hasError" : ""}`}>
                        <div className="field-row">
                          <div className="field-label">Cantidad cuotas *</div>
                          <div className="field-value p0">
                            <input
                              type="number"
                              min="1"
                              className={`field-input ${errors.cantidadCuotas ? "is-invalid" : ""}`}
                              {...register("cantidadCuotas")}
                              placeholder="Ej: 12"
                            />
                          </div>
                        </div>
                        {errors.cantidadCuotas && (
                          <div className="fieldError">
                            {errors.cantidadCuotas.message}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="venta-col">
                    <div className={`fieldRow ${errors.montoTotalPlanificado ? "hasError" : ""}`}>
                      <div className="field-row">
                        <div className="field-label vp-label-monto">
                          <span
                            className="vp-label-monto__icon"
                            title={
                              isCorreccionMonto
                                ? importeManual
                                  ? `Importe del nuevo plan en ${correccionMontoContext.moneda}: lo indicás vos (la seña está en otra moneda), como máximo el monto nuevo`
                                  : "Capital corregido: monto nuevo − seña"
                                : isReemplazo
                                ? "Saldo pendiente real a redistribuir en el nuevo cronograma"
                                : montoPlanReadonly
                                  ? "Coincide con el monto de la venta"
                                  : planSinControl
                                    ? `Total del plan en ${monedaPlanElegida}: no se compara con el monto de la venta`
                                    : "Monto total planificado *"
                            }
                            aria-label={
                              isCorreccionMonto
                                ? importeManual
                                  ? "Importe del nuevo plan"
                                  : "Capital corregido a financiar"
                                : isReemplazo
                                ? "Saldo pendiente real a redistribuir"
                                : montoPlanReadonly
                                  ? "Monto total planificado (igual a la venta)"
                                  : "Monto total planificado"
                            }
                          >
                            <Info size={14} />
                          </span>
                          <span className="vp-label-monto__text">
                            {isCorreccionMonto
                              ? importeManual
                                ? "Importe del nuevo plan *"
                                : "Capital a financiar *"
                              : isReemplazo
                              ? "Saldo pendiente real a redistribuir *"
                              : "Monto total planificado *"}
                          </span>
                        </div>
                        <div
                          className={`field-value p0${montoPlanReadonly ? " is-readonly" : ""}`}
                        >
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            inputMode="decimal"
                            className={`field-input vp-input-monto ${montoPlanReadonly ? "is-readonly" : ""} ${errors.montoTotalPlanificado ? "is-invalid" : ""}`}
                            onWheel={(e) => e.currentTarget.blur()}
                            readOnly={montoPlanReadonly}
                            aria-readonly={montoPlanReadonly}
                            {...register("montoTotalPlanificado")}
                            placeholder="0"
                          />
                        </div>
                      </div>
                      {errors.montoTotalPlanificado && (
                        <div className="fieldError">
                          {errors.montoTotalPlanificado.message}
                        </div>
                      )}
                    </div>

                    <div className={`fieldRow ${errors.fechaInicio ? "hasError" : ""}`}>
                      <div className="field-row">
                        <div className="field-label">Fecha inicio *</div>
                        <div className="field-value p0">
                          <input
                            type="date"
                            className={`field-input ${errors.fechaInicio ? "is-invalid" : ""}`}
                            {...register("fechaInicio")}
                          />
                        </div>
                      </div>
                      {errors.fechaInicio && (
                        <div className="fieldError">
                          {errors.fechaInicio.message}
                        </div>
                      )}
                    </div>

                    {!isContado && (
                      <div className={`fieldRow ${errors.montoAnticipo ? "hasError" : ""} ${isAnticipoCuotas ? "vp-field-anticipo--required" : ""}`}>
                        <div className="field-row">
                          <div className="field-label">{isAnticipoCuotas ? "Anticipo *" : "Anticipo"}</div>
                          <div className="field-value p0">
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              inputMode="decimal"
                              className={`field-input vp-input-monto ${errors.montoAnticipo ? "is-invalid" : ""}`}
                              onWheel={(e) => e.currentTarget.blur()}
                              {...register("montoAnticipo")}
                              placeholder="0"
                            />
                          </div>
                        </div>
                        {errors.montoAnticipo && (
                          <div className="fieldError">
                            {errors.montoAnticipo.message}
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="venta-col venta-col--span-all">
                    <div className="fieldRow">
                      <div className="field-row">
                        <div className="field-label">Observaciones</div>
                        <div className="field-value p0">
                          <input
                            className="field-input"
                            {...register("observaciones")}
                            placeholder="Observaciones del plan"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="fieldRow">
                      <div className="field-row">
                        <div className="field-label">Descripción</div>
                        <div className="field-value p0">
                          <input
                            className="field-input"
                            {...register("descripcion")}
                            placeholder="Descripción del plan"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* B. Configuración del cronograma (visible salvo PERSONALIZADO) */}
              {showConfigGeneracion && (
                <div className="vp-plan-form__section vp-plan-form__config">
                  <h6 className="vp-plan-form__subtitle">Configuración del cronograma</h6>
                  <div className="venta-grid" style={{ "--sale-label-w": "200px" }}>
                    <div className="venta-col">
                      <div className={`fieldRow ${errors.primerVencimiento ? "hasError" : ""}`}>
                        <div className="field-row">
                          <div className="field-label vp-label-primer-vencimiento">Primer vencimiento *</div>
                          <div className="field-value p0">
                            <input
                              type="date"
                              className={`field-input ${errors.primerVencimiento ? "is-invalid" : ""}`}
                              {...register("primerVencimiento")}
                            />
                          </div>
                        </div>
                        {errors.primerVencimiento && (
                          <div className="fieldError">{errors.primerVencimiento.message}</div>
                        )}
                      </div>
                    </div>
                    {!isContado && (
                      <div className="venta-col">
                        <div className={`fieldRow ${errors.cadencia ? "hasError" : ""}`}>
                          <div className="field-row">
                            <div className="field-label">Cadencia *</div>
                            <div className="field-value p0">
                              <Controller
                                name="cadencia"
                                control={control}
                                render={({ field: { onChange, value } }) => (
                                  <NiceSelect
                                    value={value ?? "mensual"}
                                    options={CADENCIA_OPTIONS}
                                    placeholder="Seleccionar"
                                    usePortal
                                    onChange={onChange}
                                  />
                                )}
                              />
                            </div>
                          </div>
                          {errors.cadencia && (
                            <div className="fieldError">{errors.cadencia.message}</div>
                          )}
                        </div>
                      </div>
                    )}
                    <div className="venta-col venta-col--span-all">
                      {pendingRegenerarConfirm ? (
                        <div className="vp-plan-form__confirm-regenerar">
                          <p className="vp-plan-form__confirm-msg">El cronograma actual será reemplazado. ¿Regenerar?</p>
                          <div className="vp-plan-form__confirm-actions">
                            <button type="button" className="btn btn-outline" onClick={() => setPendingRegenerarConfirm(false)}>
                              Cancelar
                            </button>
                            <button type="button" className="btn btn-primary" onClick={handleConfirmarRegenerar}>
                              Sí, regenerar
                            </button>
                          </div>
                        </div>
                      ) : (
                        <>
                          <p className="vp-plan-form__config-hint">Completá los campos obligatorios y generá. Al generar se reemplaza el cronograma actual.</p>
                          <button
                            type="button"
                            className="btn btn-primary vp-btn-generar"
                            onClick={handleGenerarCronograma}
                          >
                            Generar cronograma
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              )}

              {/* C. Cronograma de cuotas */}
              <div className="vp-plan-form__section vp-plan-form__cronograma">
                {tipoFinanciacion === "PERSONALIZADO" && (
                  <p className="vp-plan-form__cronograma-manual-hint">
                    Cargá las cuotas manualmente. Agregá o eliminá filas según necesites. La cantidad se sincroniza automáticamente.
                  </p>
                )}
                <div className="vp-plan-form__cronograma-header">
                  <h6 className="vp-plan-form__subtitle">
                    Cronograma de cuotas
                  </h6>
                  <span className="vp-plan-form__cuota-counter">
                    Cuotas cargadas: {fields.length}
                    {cantidadCuotasTarget != null ? ` / ${cantidadCuotasTarget}` : ""}
                  </span>
                </div>
                {cronogramaErrorMsg && (
                  <div ref={cronogramaErrorRef} className="vp-plan-form__cuota-error mb-2" role="alert">
                    {cronogramaErrorMsg}
                  </div>
                )}
                <div className="vp-table-wrap">
                  <table className="vp-table vp-table--edit">
                    <thead>
                      <tr>
                        <th>Nº</th>
                        <th>Tipo</th>
                        <th>Vencimiento</th>
                        <th className="vp-th-num">Monto</th>
                        <th>Descripción</th>
                        <th className="vp-th-actions"></th>
                      </tr>
                    </thead>
                    <tbody>
                      {fields.map((field, i) => (
                        <tr key={field.id}>
                          <td>
                            <input
                              type="number"
                              min="1"
                              className={`vp-cell-input field-input ${errors.cuotas?.[i]?.numeroCuota ? "is-invalid" : ""}`}
                              {...register(`cuotas.${i}.numeroCuota`)}
                              style={{ width: 60 }}
                            />
                            {errors.cuotas?.[i]?.numeroCuota && (
                              <div className="vp-plan-form__cell-error">
                                {errors.cuotas[i].numeroCuota.message}
                              </div>
                            )}
                          </td>
                          <td>
                            <Controller
                              name={`cuotas.${i}.tipoCuota`}
                              control={control}
                              render={({ field: { onChange, value } }) => (
                                <NiceSelect
                                  value={value ?? ""}
                                  options={TIPOS_CUOTA_OPTIONS}
                                  placeholder="Seleccionar"
                                  showPlaceholderOption
                                  usePortal
                                  onChange={onChange}
                                />
                              )}
                            />
                            {errors.cuotas?.[i]?.tipoCuota && (
                              <div className="vp-plan-form__cell-error">
                                {errors.cuotas[i].tipoCuota.message}
                              </div>
                            )}
                          </td>
                          <td>
                            <input
                              type="date"
                              className={`vp-cell-input field-input ${errors.cuotas?.[i]?.fechaVencimiento ? "is-invalid" : ""}`}
                              {...register(`cuotas.${i}.fechaVencimiento`)}
                              style={{ minWidth: 130 }}
                            />
                            {errors.cuotas?.[i]?.fechaVencimiento && (
                              <div className="vp-plan-form__cell-error">
                                {errors.cuotas[i].fechaVencimiento.message}
                              </div>
                            )}
                          </td>
                          <td className="vp-cell-num vp-cell-monto">
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              inputMode="decimal"
                              className={`vp-cell-input field-input vp-input-monto ${errors.cuotas?.[i]?.montoOriginal ? "is-invalid" : ""}`}
                              onWheel={(e) => e.currentTarget.blur()}
                              {...register(`cuotas.${i}.montoOriginal`)}
                              style={{ width: 110 }}
                            />
                            {errors.cuotas?.[i]?.montoOriginal && (
                              <div className="vp-plan-form__cell-error">
                                {errors.cuotas[i].montoOriginal.message}
                              </div>
                            )}
                          </td>
                          <td>
                            <input
                              type="text"
                              className="vp-cell-input field-input"
                              {...register(`cuotas.${i}.descripcion`)}
                              placeholder="Opcional"
                              style={{ minWidth: 100 }}
                            />
                          </td>
                          <td className="vp-td-actions">
                            <button
                              type="button"
                              className="tl-icon tl-icon--delete"
                              onClick={() => handleRemoveCuota(i)}
                              aria-label="Eliminar cuota"
                              title="Eliminar cuota"
                              disabled={fields.length <= 1}
                            >
                              <Trash2 size={18} strokeWidth={2} />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <button
                  type="button"
                  className="btn btn-primary vp-btn-agregar-cuota"
                  onClick={handleAppendCuota}
                >
                  + Agregar cuota
                </button>
              </div>
            </form>
          </div>

          {/* Footer sticky compacto */}
          <div className="cclf-footer vp-plan-form__footer">
            <button
              className="btn btn-outline"
              type="button"
              onClick={handleCancel}
            >
              Cancelar
            </button>
            <button
              className="btn btn-primary"
              type="submit"
              form={formId}
              disabled={saving}
            >
              {saving ? "Guardando…" : isCorreccionMonto ? "Corregir monto" : isReemplazo ? accionReemplazo : "Crear plan"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
