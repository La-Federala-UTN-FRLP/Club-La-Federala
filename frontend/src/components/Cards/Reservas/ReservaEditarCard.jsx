// src/components/Reservas/ReservaEditarCard.jsx
import { useEffect, useRef, useState, useMemo } from "react";
import { useForm, Controller } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import EditarBase from "../Base/EditarBase.jsx";
import SuccessAnimation from "../Base/SuccessAnimation.jsx";
import NiceSelect from "../../Base/NiceSelect.jsx";
import { updateReserva, getReservaById } from "../../../lib/api/reservas.js";
import { useAuth } from "../../../app/providers/AuthProvider.jsx";
import { canEditByEstadoOperativo, isEliminado } from "../../../utils/estadoOperativo";
import { esReservaConsumida, estadosReservaDisponibles } from "./reservaEstados.js";
import { reservaCreateSchema } from "../../../lib/validations/reservaCreate.schema.js"; // Reutilizamos el schema o creamos uno partial si hiciera falta. Para update completo sirve.

/* -------------------------- Helpers fechas -------------------------- */
function toDateInputValue(v) {
  if (!v) return "";
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return "";
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}
function fromDateInputToISO(s) {
  if (!s) return null;
  
  if (s instanceof Date) {
    if (Number.isNaN(s.getTime())) return null;
    // Extract YYYY-MM-DD safely from ISO part (assuming UTC which is standard for Date inputs)
    // Or just use the ISO string if we don't strictly need T12.
    // To match previous logic (T12):
    try {
      const iso = s.toISOString(); // "2026-01-25T00:00:00.000Z"
      return iso.split('T')[0] + "T12:00:00.000Z";
    } catch {
      return null;
    }
  }

  const str = String(s);
  if (!str.trim()) return null;
  // If exact YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
      const date = new Date(`${str}T12:00:00.000Z`);
      return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  // Fallback for other strings
  const date = new Date(str);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/**
 * Día (YYYY-MM-DD) de un valor del formulario. El resolver de Zod convierte el texto del input en
 * Date a las 00:00 UTC; sin normalizar, la comparación con el valor inicial (texto) siempre daba
 * distinta y se reenviaban fechas que el usuario no había tocado.
 */
function diaDelFormulario(v) {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? "" : v.toISOString().slice(0, 10);
  return v == null ? "" : String(v);
}

/* ========================================================================== */

export default function ReservaEditarCard({
  open,
  reserva,
  reservaId,
  reservas,
  onCancel,
  onSaved,
  entityType = "Reserva",
}) {
  const { user } = useAuth();
  const isInmobiliaria = user?.role === 'INMOBILIARIA';
  const [detalle, setDetalle] = useState(reserva || null);
  const [saving, setSaving] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [numeroBackendError, setNumeroBackendError] = useState(null);
  // AI-067: rectificación de la moneda (solo sin seña, sin venta y sin negociación; lo decide el servidor).
  const [monedaNueva, setMonedaNueva] = useState(null);
  const [ofertaNueva, setOfertaNueva] = useState("");
  useEffect(() => { setMonedaNueva(null); setOfertaNueva(""); }, [open, detalle?.id, detalle?.moneda]);
  // AI-080: moneda de la seña. null mientras el usuario no la elige.
  const [monedaSenaElegida, setMonedaSenaElegida] = useState(null);
  useEffect(() => { setMonedaSenaElegida(null); }, [open, detalle?.id, detalle?.monedaSena]);
  const monedaSenaActual = detalle?.monedaSena ?? detalle?.moneda ?? "USD";
  // Si no la eligió, sigue a la de la oferta cuando esta se rectifica, salvo que ya fueran distintas.
  const monedaSena = monedaSenaElegida
    ?? (monedaNueva && monedaSenaActual === detalle?.moneda ? monedaNueva : monedaSenaActual);
  const [generalError, setGeneralError] = useState(null);
  // R-02 / AI-063: una reserva consumida por una venta conserva seña, cliente, fechas y estado como
  // historial de esa venta. El backend rechaza cambiarlos (409); acá se muestran como solo lectura.
  const consumida = esReservaConsumida(detalle);

  // ancho de label
  const [labelW, setLabelW] = useState(180);
  const containerRef = useRef(null);

  // Hook Form
  const {
    register,
    handleSubmit,
    control,
    reset,
    watch,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(reservaCreateSchema),
    defaultValues: {
      fecha: "",
      plazoReserva: "",
      loteId: undefined,
      clienteId: undefined,
      inmobiliariaId: undefined,
      montoSeña: undefined,
      numero: "",
      estado: "ACTIVA",
      userRole: user?.role,
      // observaciones: "", // Si se agrega al UI
    },
    mode: "onChange",
  });

  /* 2) GET de reserva al abrir y cuando cambia la prop reserva */
  useEffect(() => {
    let abort = false;
    async function run() {
      if (!open) return;

      const idToUse = reserva?.id ?? reservaId;

      if (idToUse != null) {
        try {
          const response = await getReservaById(idToUse);
          const full = response?.data ?? response;
          if (!abort && full) {
            const originalReserva = reserva || (Array.isArray(reservas) ? reservas.find(r => `${r.id}` === `${idToUse}`) : null);
            const preservedMapId = originalReserva?.lote?.mapId ?? originalReserva?.lotMapId ?? full?.lote?.mapId ?? full?.lotMapId ?? null;
            
            // Preservar ofertaInicial si viene null en el full (por cache/error) pero estaba en el original
            const preservedOferta = full?.ofertaInicial != null ? full.ofertaInicial : originalReserva?.ofertaInicial;

            let enriched = { ...full };
            if (preservedMapId) {
                enriched.lotMapId = preservedMapId;
                if (enriched.lote) {
                    enriched.lote = { ...enriched.lote, mapId: preservedMapId };
                }
            }
            if (preservedOferta != null) {
                enriched.ofertaInicial = preservedOferta;
            }
            
            setDetalle(enriched);
          }
        } catch (e) {
          console.error("Error obteniendo reserva por id:", e);
          if (reserva && !abort) {
            setDetalle(reserva);
          } else if (reservaId != null && Array.isArray(reservas) && !abort) {
            const found = reservas.find(r => `${r.id}` === `${reservaId}`);
            if (found) setDetalle(found);
          }
        }
      } else if (reserva) {
        if (!abort) setDetalle(reserva);
      }
    }
    run();
    return () => { abort = true; };
  }, [open, reservaId, reservas, reserva, reserva?.id]);


  /* 3) Populate Form (Reset) cuando 'detalle' cambia */
  useEffect(() => {
    if (!open || !detalle) return;

    const fechaReservaISO = detalle.fechaReserva ?? null;
    const plazoReservaISO = detalle.fechaFinReserva ?? null;
    
    // Preparar valores para el formulario
    // Nota: aunque loteId e inmobiliariaId sean read-only en casos, los seteamos para validación
    const initialInmobId = detalle.inmobiliaria?.id ?? detalle.inmobiliariaId ?? undefined;
    const initialClienteId = detalle.cliente?.id ?? detalle.clienteId ?? undefined;
    const initialLoteId = detalle.lote?.id ?? detalle.loteId ?? undefined;

    reset({
      fecha: toDateInputValue(fechaReservaISO),
      plazoReserva: toDateInputValue(plazoReservaISO),
      loteId: initialLoteId ? Number(initialLoteId) : undefined,
      clienteId: initialClienteId ? Number(initialClienteId) : undefined,
      inmobiliariaId: initialInmobId ? Number(initialInmobId) : undefined,
      montoSeña: detalle.seña != null ? Number(detalle.seña) : detalle.sena != null ? Number(detalle.sena) : undefined,
      ofertaInicial: detalle.ofertaInicial != null ? Number(detalle.ofertaInicial) : undefined,
      numero: detalle.numero != null ? String(detalle.numero) : "",
      estado: String(detalle.estado ?? "ACTIVA"),
      userRole: user?.role,
    });
    setNumeroBackendError(null);

  }, [open, detalle, reset, user]);




  /* Calcular label width */
  useEffect(() => {
    const labels = [
      "NÚMERO DE RESERVA", "LOTE", "CLIENTE", "INMOBILIARIA", "ESTADO", "SEÑA", "OFERTA INICIAL",
      "FECHA RESERVA", "FECHA DE ACTUALIZACIÓN", "PLAZO DE RESERVA"
    ];
    const longest = Math.max(...labels.map(s => s.length));
    const computed = Math.min(240, Math.max(160, Math.round(longest * 8.6) + 20));
    setLabelW(computed);
  }, [open, detalle?.id]);


  /* 7) LOGICA PATCH */
  function buildPatch(data) {
    const patch = {};

    // Reserva consumida: solo el número de reserva es editable. Los campos protegidos no se envían
    // aunque el formulario tenga otros valores (el backend igual los rechazaría con 409).
    if (consumida) {
      const initialNum = detalle?.numero != null ? String(detalle.numero) : "";
      if (!isInmobiliaria && data.numero !== initialNum) patch.numero = data.numero;
      return patch;
    }

    // Estado logic
    const estadoActual = String(detalle?.estado ?? "").toUpperCase();
    const nuevoEstado = String(data.estado ?? "").toUpperCase(); // data.estado puede venir del form (si agregamos campo estado al form state) -> agregarlo a defaultValues
    // Pero en el form data.userRole puede venir
    
    // Como estado no está en el schema de create (creo?), pero en EditarCard sí hay select de estado.
    // Necesitamos asegurarnos que 'estado' esté en el formValues de useForm. Lo agregué a defaultValues.

    if (nuevoEstado !== estadoActual) {
      if (isInmobiliaria) {
         if (estadoActual === "CANCELADA") throw new Error("No se puede cambiar el estado de una reserva cancelada.");
         if (nuevoEstado !== "CANCELADA") throw new Error("Solo se puede cambiar el estado a 'Cancelada'.");
      }
      patch.estado = data.estado; 
    }

    // Fechas
    const initialFR = toDateInputValue(detalle?.fechaReserva);
    if (diaDelFormulario(data.fecha) !== initialFR) {
      patch.fechaReserva = fromDateInputToISO(data.fecha);
    }

    const initialPlazo = toDateInputValue(detalle?.fechaFinReserva);
    if (diaDelFormulario(data.plazoReserva) !== initialPlazo) {
      patch.fechaFinReserva = fromDateInputToISO(data.plazoReserva);
    }

    // Seña
    const initialSena = detalle?.seña != null ? Number(detalle.seña) : detalle?.sena != null ? Number(detalle.sena) : undefined;
    const currentSena = data.montoSeña; // el form field se llama montoSeña en schema
    const cambiaImporteSena = currentSena !== initialSena;
    const cambiaMonedaSena = monedaSena !== monedaSenaActual;
    if (cambiaImporteSena) patch.seña = currentSena ?? null; // Si es undefined/null enviar null
    // AI-080: la moneda solo se envía si el usuario la cambió; así, editar solo el importe no reenvía
    // una moneda vieja que pise la de otra edición.
    if (cambiaMonedaSena) patch.monedaSena = monedaSena;
    // La seña (importe y moneda) que se vio al abrir el formulario: si otra operación la cambió, el
    // servidor responde 409 en lugar de aplicar el importe en otra moneda o pisar ese cambio.
    if (cambiaImporteSena || cambiaMonedaSena) {
      patch.senaEsperada = initialSena ?? null;
      if (detalle?.monedaSena) patch.monedaSenaEsperada = detalle.monedaSena;
    }

    // AI-067: rectificación de moneda con la oferta acordada en la nueva moneda (no se convierte).
    if (monedaNueva && detalle?.moneda && monedaNueva !== detalle.moneda) {
      const n = Number(ofertaNueva);
      if (ofertaNueva === "" || !Number.isFinite(n) || n <= 0) {
        throw new Error(`Indicá la oferta acordada en ${monedaNueva}.`);
      }
      patch.moneda = monedaNueva;
      patch.ofertaInicial = n;
    }

    // Inmobiliaria
    if (!isInmobiliaria) {
      const initialInmob = detalle?.inmobiliaria?.id ?? detalle?.inmobiliariaId;
      // Sin inmobiliaria (La Federala) el formulario tiene undefined y el detalle null: no es un cambio.
      if ((data.inmobiliariaId ?? null) !== (initialInmob ?? null)) {
        patch.inmobiliariaId = data.inmobiliariaId || null;
      }
    }

    // Numero (Solo NO inmobiliaria)
    if (!isInmobiliaria) {
       const initialNum = detalle?.numero != null ? String(detalle.numero) : "";
       if (data.numero !== initialNum) {
         patch.numero = data.numero;
       }
    }

    // Cliente
    const initialCli = detalle?.cliente?.id ?? detalle?.clienteId;
    if (data.clienteId !== initialCli) {
      patch.clienteId = Number(data.clienteId);
    }

    return patch;
  }

  const onSubmit = async (data) => {
    // Bloquear guardado si está eliminada
    if (isEliminado(detalle)) {
      setNumeroBackendError("No se puede editar una reserva eliminada. Reactívala para modificarla.");
      return;
    }

    try {
      setSaving(true);
      setNumeroBackendError(null);
      setGeneralError(null);

      const patch = buildPatch(data);

      if (Object.keys(patch).length === 0) {
        setSaving(false);
        onCancel?.();
        return;
      }


      const response = await updateReserva(detalle.id, patch);
      if (!response || !response.success) {
        throw new Error(response?.message || "No se pudo guardar la reserva.");
      }

      const updated = response?.data ?? response;
       // Merge rapido para actualizar UI sin reload completo
       const mapId = updated?.lote?.mapId ?? detalle?.lote?.mapId ?? updated?.lotMapId ?? detalle?.lotMapId ?? null;
      const enrichedUpdated = {
        ...updated,
        numero: updated?.numero ?? detalle?.numero ?? null,
        lotMapId: mapId ?? updated?.lotMapId ?? null,
        lote: updated?.lote ? { ...updated.lote, mapId: mapId ?? updated.lote.mapId ?? null } : updated?.lote ?? null,
        ofertaInicial: updated?.ofertaInicial ?? detalle?.ofertaInicial ?? null,
      };

      setDetalle(enrichedUpdated);
      setShowSuccess(true);
      
      setTimeout(() => {
        setShowSuccess(false);
        setSaving(false);
        onSaved?.(enrichedUpdated);
        onCancel?.();
      }, 1500);

    } catch (e) {
      console.error("Error guardando reserva:", e);
      const msg = e?.message || "";
      if (msg.toLowerCase().includes("número de reserva") || (/numero/i.test(msg) && /(unique|único|existe|existente)/i.test(msg))) {
        setNumeroBackendError(msg.includes("unique") ? "Ya existe una reserva con este número" : msg);
      } else {
        setGeneralError(msg || "No se pudo guardar la reserva.");
      }
      setSaving(false);
    }
  };

  const handleResetForm = () => {
    // Simplemente forzar reset con detalle actual
    // (el useEffect ya lo hace, pero esto es para el botón reset manual)
    if(detalle) {
        const fechaReservaISO = detalle.fechaReserva ?? null;
        const plazoReservaISO = detalle.fechaFinReserva ?? null;
        const initialInmobId = detalle.inmobiliaria?.id ?? detalle.inmobiliariaId ?? undefined;
        const initialClienteId = detalle.cliente?.id ?? detalle.clienteId ?? undefined;
        const initialLoteId = detalle.lote?.id ?? detalle.loteId ?? undefined;

        reset({
            fecha: toDateInputValue(fechaReservaISO),
            plazoReserva: toDateInputValue(plazoReservaISO),
            loteId: initialLoteId ? Number(initialLoteId) : undefined,
            clienteId: initialClienteId ? Number(initialClienteId) : undefined,
            inmobiliariaId: initialInmobId ? Number(initialInmobId) : undefined,
            montoSeña: detalle.seña != null ? Number(detalle.seña) : detalle.sena != null ? Number(detalle.sena) : undefined,
            numero: detalle.numero != null ? String(detalle.numero) : "",
            estado: String(detalle.estado ?? "ACTIVA"),
            userRole: user?.role,
        });
        setMonedaSenaElegida(null);
        setNumeroBackendError(null);
    }
  };

  // Render Helpers
  const NA = "Sin información";
  const clienteNombre = (() => {
    const rs = detalle?.cliente?.razonSocial || detalle?.razonSocial || null;
    if (rs) return rs;

    const n = detalle?.cliente?.nombre || detalle?.clienteNombre;
    const a = detalle?.cliente?.apellido || detalle?.clienteApellido;
    const j = [n, a].filter(Boolean).join(" ");
    return j || NA;
  })();
  const loteInfo = (() => {
    // 1. Unify mapId
    const mapId = detalle?.lote?.mapId ?? detalle?.lotMapId ?? detalle?.loteId;

    // 2. Try fraction/parcel from detailed object
    if (detalle?.lote) {
      const fraccion = detalle.lote.fraccion?.numero;
      const numero = detalle.lote.numero;
      if (fraccion != null && numero != null) {
        return `Lote ${fraccion}-${numero}`;
      }
    }

    if (!mapId) return NA;

    const str = String(mapId).trim();
    // 3. Regex swap Lote X-Y -> Lote Y-X
    const match = str.match(/^Lote\s*(\d+)-(\d+)$/i);
    if (match) {
        const [, parte1, parte2] = match;
        return `Lote ${parte2}-${parte1}`;
    }

    if (str.toLowerCase().startsWith('lote')) return str;
    return `Lote N° ${str}`;
  })();

  const fechaAct = detalle?.updatedAt ? new Date(detalle.updatedAt).toLocaleDateString("es-AR") : NA;
  const fechaCre = detalle?.createdAt ? new Date(detalle.createdAt).toLocaleDateString("es-AR") : NA;
  
  // Disponibilidad de estados según transiciones permitidas. R-02: una reserva consumida por una
  // venta solo muestra su estado actual (el backend rechaza cualquier cambio).
  const estadosDisponibles = useMemo(
    () => estadosReservaDisponibles(detalle?.estado, { consumida }),
    [detalle?.estado, consumida],
  );

  if (!open || !detalle) return null;

  const estaEliminada = isEliminado(detalle);
  const puedeEditar = canEditByEstadoOperativo(detalle);
  const isExpirada = String(detalle?.estado ?? "").toUpperCase() === "EXPIRADA";
  
  // Observar el estado seleccionado en el formulario
  const estadoSeleccionado = watch("estado");
  
  // Detectar si estamos en proceso de reactivación
  const estadoEnReactivacion = isExpirada && estadoSeleccionado === "ACTIVA";
  const senaSoloLectura = estaEliminada || isInmobiliaria || isExpirada || consumida;
  const monedaReserva = detalle?.moneda ?? "USD";
  const senaActual = Number(detalle?.seña ?? detalle?.sena ?? 0) || 0;
  // AI-067: se ofrece rectificar la moneda solo sin venta, sin seña y sin negociación (oferta actual =
  // inicial y estado ACTIVA). El servidor lo vuelve a verificar con el lote bloqueado.
  const monedaRectificable = !estaEliminada && !consumida && senaActual === 0 && detalle?.moneda != null
    && String(detalle?.estado ?? "").toUpperCase() === "ACTIVA"
    && Number(detalle?.ofertaActual ?? detalle?.ofertaInicial) === Number(detalle?.ofertaInicial);
  const rectificando = monedaNueva != null && monedaNueva !== monedaReserva;

  return (
    <>
      <SuccessAnimation show={showSuccess} message={`¡${entityType} guardada exitosamente!`} />

      <EditarBase
        open={open}
        title={`Reserva N° ${detalle?.numero ?? detalle?.id ?? "—"}`}
        onCancel={() => {
          setSaving(false);
          setShowSuccess(false);
          onCancel?.();
        }}
        onSave={handleSubmit(onSubmit)}
        onReset={handleResetForm}
        saving={saving}
        saveButtonText={puedeEditar ? "Guardar cambios" : null}
      >
        <div style={{ "--sale-label-w": `${labelW}px` }}>
          {estaEliminada && (
            <div className="alert alert-warning" style={{ marginBottom: '1rem', padding: '0.75rem 1rem', backgroundColor: '#fef3c7', border: '1px solid #fbbf24', borderRadius: '0.375rem', color: '#92400e' }}>
              <strong>Reserva eliminada:</strong> No se puede editar una reserva eliminada. Reactívala para modificarla.
            </div>
          )}
          
          {consumida && (
            <div role="note" className="alert alert-info" style={{ marginBottom: '1rem', padding: '0.75rem 1rem' }}>
              <strong>Reserva consumida por una venta.</strong> La seña, el cliente, la oferta, las fechas y el estado
              forman parte de esa venta y se conservan como historial, aunque la venta se cancele: no se pueden
              modificar. Solo se puede actualizar el número de reserva.
            </div>
          )}

          <h3 className="venta-section-title">Información de la reserva</h3>

          <div className="venta-grid" ref={containerRef}>
            {/* Columna izquierda */}
            <div className="venta-col">
              <div className="field-row">
                <div className="field-label">LOTE</div>
                <div className="field-value is-readonly">{loteInfo}</div>
              </div>

              <div className={`fieldRow ${errors.fecha ? "hasError" : ""}`}>
                  <div className="field-row">
                    <div className="field-label">FECHA</div>
                    {isInmobiliaria || estaEliminada || isExpirada || consumida ? (
                      <div className="field-value is-readonly">
                        {detalle?.fechaReserva ? new Date(detalle.fechaReserva).toLocaleDateString('es-AR') : "—"}
                      </div>
                    ) : (
                      <div className="field-value p0">
                        <input
                          className={`field-input ${errors.fecha ? "is-invalid" : ""}`}
                          type="date"
                          {...register("fecha")}
                        />
                      </div>
                    )}
                  </div>
                  {errors.fecha && <div className="fieldError">{errors.fecha.message}</div>}
              </div>

              <div className="field-row">
                <div className="field-label">CLIENTE</div>
                <div className="field-value is-readonly">{clienteNombre}</div>
                {/* Nota: Cliente era editable en el original, pero el UI mostraba read-only nombre. 
                    En el código original: 
                    <div className="field-value is-readonly">{clienteNombre}</div>
                    No había input para cambiar cliente en Editar?
                    Revisando el código original... 
                    Linea 599: <div className="field-value is-readonly">{clienteNombre}</div>
                    PERO el patch logic tenia: `if (data.clienteId !== initialCli)`.
                    Parece que NO habia selector de cliente habilitado en el render del original. 
                    Solo estaba preparado el logic. 
                    Voy a mantenerlo read-only como estaba visually en el original.
                */}
              </div>

              <div className={`fieldRow ${errors.inmobiliariaId ? "hasError" : ""}`}>
                  <div className="field-row">
                    <div className="field-label">INMOBILIARIA</div>
                    <div className="field-value is-readonly">
                      {detalle?.inmobiliaria?.nombre || detalle?.inmobiliariaNombre || "La Federala"}
                    </div>
                  </div>
                  {errors.inmobiliariaId && <div className="fieldError">{errors.inmobiliariaId.message}</div>}
              </div>

              <div className="field-row">
                <div className="field-label">ESTADO</div>
                <div className="field-value p0">
                   <Controller
                      name="estado"
                      control={control}
                      render={({ field: { onChange, value } }) => (
                          <NiceSelect
                            value={value}
                            options={estadosDisponibles}
                            placeholder=""
                            showPlaceholderOption={false}
                            onChange={(val) => !estaEliminada && onChange(val)}
                            disabled={estaEliminada || consumida || (isInmobiliaria && String(detalle?.estado ?? "").toUpperCase() === "CANCELADA")}
                          />
                      )}
                   />
                   {consumida && (
                     <div role="note" style={{ marginTop: 4, fontSize: 12, color: "#6b7280" }}>
                       Reserva consumida por una venta: se conserva como historial y no admite cambios de estado.
                     </div>
                   )}
                </div>
              </div>
            </div>

            {/* Columna derecha */}
            <div className="venta-col">
              <div className={`fieldRow ${errors.numero || numeroBackendError ? "hasError" : ""}`}>
                <div className="field-row">
                  <div className="field-label">NÚMERO DE RESERVA</div>
                  {isInmobiliaria || estaEliminada || isExpirada ? (
                    <div className="field-value is-readonly">{detalle?.numero ?? "—"}</div>
                  ) : (
                    <div className="field-value p0">
                      <input
                        className={`field-input ${errors.numero || numeroBackendError ? "is-invalid" : ""}`}
                        type="text"
                        placeholder="Ej: RES-2025-01"
                        {...register("numero")}
                      />
                    </div>
                  )}
                </div>
                {(errors.numero || numeroBackendError) && (
                    <div className="fieldError">{numeroBackendError || errors.numero?.message}</div>
                )}
              </div>

              <div className={`fieldRow ${errors.plazoReserva ? "hasError" : ""}`}>
                  <div className="field-row">
                    <div className="field-label">PLAZO DE RESERVA</div>
                    {(isInmobiliaria || estaEliminada || consumida || (isExpirada && !estadoEnReactivacion)) ? (
                      <div className="field-value is-readonly">
                        {detalle?.fechaFinReserva ? new Date(detalle.fechaFinReserva).toLocaleDateString('es-AR') : "—"}
                      </div>
                    ) : (
                      <div className="field-value p0">
                        <input
                          className={`field-input ${errors.plazoReserva ? "is-invalid" : ""}`}
                          type="date"
                          min={detalle?.fechaFinReserva ? toDateInputValue(detalle.fechaFinReserva) : undefined}
                          {...register("plazoReserva")}
                        />
                      </div>
                    )}
                  </div>
                  {errors.plazoReserva && <div className="fieldError">{errors.plazoReserva.message}</div>}
              </div>

                {/* OFERTA INICIAL (solo lectura; AI-067: en la moneda de la reserva, rectificable antes de compromisos) */}
                <div className="field-row">
                    <div className="field-label">OFERTA INICIAL</div>
                    {rectificando ? (
                      <div className="field-value p0 venta-monto-wrapper">
                        <input
                          className="field-input"
                          type="number"
                          inputMode="decimal"
                          min="0"
                          step="0.01"
                          aria-label={`Oferta acordada en ${monedaNueva}`}
                          placeholder={`Oferta en ${monedaNueva}`}
                          value={ofertaNueva}
                          onChange={(e) => setOfertaNueva(e.target.value)}
                          style={{ paddingRight: "76px" }}
                        />
                        <select className="venta-monto-currency-select" aria-label="Moneda de la reserva" value={monedaNueva}
                          onChange={(e) => { setMonedaNueva(e.target.value); setOfertaNueva(""); }}>
                          <option value="USD">USD</option>
                          <option value="ARS">ARS</option>
                        </select>
                      </div>
                    ) : (
                      <div className="field-value is-readonly venta-monto-wrapper">
                         {(() => {
                           const valor = detalle?.ofertaInicial;
                           if (valor == null || valor === '' || valor === undefined) return "Sin información";
                           const num = typeof valor === 'number' ? valor : Number(String(valor).replace(/[^0-9.-]/g, ''));
                           if (isNaN(num)) return "Sin información";
                           return num.toLocaleString("es-AR", { style: "currency", currency: monedaReserva, minimumFractionDigits: 2, maximumFractionDigits: 2 });
                         })()}
                         {monedaRectificable && (
                           <select className="venta-monto-currency-select" aria-label="Moneda de la reserva" value={monedaReserva}
                             onChange={(e) => { setMonedaNueva(e.target.value); setOfertaNueva(""); }}>
                             <option value="USD">USD</option>
                             <option value="ARS">ARS</option>
                           </select>
                         )}
                      </div>
                    )}
                </div>

                <div className={`fieldRow ${errors.montoSeña ? "hasError" : ""}`}>
                <div className="field-row">
                    <div className="field-label">SEÑA</div>
                    <div className={`field-value p0 ${senaSoloLectura ? "is-readonly" : ""}`} style={{ position: "relative" }}>
                      <input
                        aria-label="Seña"
                        className={`field-input ${senaSoloLectura ? "is-readonly" : ""} ${errors.montoSeña ? "is-invalid" : ""}`}
                        type="number"
                        inputMode="decimal"
                        min="0"
                        step="0.01"
                        {...register("montoSeña", { valueAsNumber: true })}
                        style={{ paddingRight: "76px" }}
                        disabled={senaSoloLectura}
                        readOnly={senaSoloLectura}
                      />
                      {/* AI-080: la moneda de la seña se elige aparte de la de la oferta; no convierte el importe. */}
                      <select
                        className="venta-monto-currency-select"
                        aria-label="Moneda de la seña"
                        value={monedaSena}
                        onChange={(e) => setMonedaSenaElegida(e.target.value)}
                        disabled={senaSoloLectura}
                      >
                        <option value="USD">USD</option>
                        <option value="ARS">ARS</option>
                      </select>
                    </div>
                </div>
                {consumida && (
                  <div role="note" className="fieldHint">
                    La seña y su moneda forman parte de la venta que consumió la reserva: no se modifican.
                  </div>
                )}
                {errors.montoSeña && <div className="fieldError">{errors.montoSeña.message}</div>}
              </div>

              <div className="field-row">
                <div className="field-label">FECHA DE ACTUALIZACIÓN</div>
                <div className="field-value is-readonly">{fechaAct}</div>
              </div>

              <div className="field-row">
                <div className="field-label">FECHA DE CREACIÓN</div>
                <div className="field-value is-readonly">{fechaCre}</div>
              </div>
            </div>
          </div>
          
          {generalError && (
            <div className="alert alert-danger" style={{ marginTop: '1rem', padding: '0.75rem 1rem', backgroundColor: '#fee', border: '1px solid #f88', borderRadius: '0.375rem', color: '#c33' }}>
              {generalError}
            </div>
          )}
        </div>
      </EditarBase>
    </>
  );
}

