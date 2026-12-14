import { useEffect, useMemo, useState, useRef } from "react";
import { Info } from "lucide-react";
import EditarBase from "../Base/EditarBase.jsx";
import SuccessAnimation from "../Base/SuccessAnimation.jsx";
import NiceSelect from "../../Base/NiceSelect.jsx";
import { updateLote, getLoteById } from "../../../lib/api/lotes.js";
import { construirPayloadLote, controlesOcupacion, normalizarCopropietarioIds, validarOcupacionAntesDeGuardar } from "./lotePayload.js";
import { getVentaAsociadaByLoteId } from "../../../lib/api/ventas.js";
import { getAllPersonas } from "../../../lib/api/personas.js";
import { uploadArchivo, getArchivosByLote, deleteArchivo, getFileSignedUrl } from "../../../lib/api/archivos.js";
import { useToast } from "../../../app/providers/ToastProvider.jsx";
import { useAuth } from "../../../app/providers/AuthProvider.jsx";
import { canSeeDeuda, canEditLoteComercial, canDeleteArchivo } from "../../../lib/auth/rbac.ui.js";
import { getLoteIdFormatted } from "../../Table/TablaLotes/utils/getters.js";
import { validarPartida } from "../../../lib/validations/loteCreate.schema.js";
import PersonaSearchSelect from "./PersonaSearchSelect.jsx";
import CompradoresMultiSelect from "../Ventas/CompradoresMultiSelect.jsx";
import LoteImageUploader from "./LoteImageUploader.jsx";

const TIPOS = [
  { value: "Lote Venta", label: "Lote Venta" },
  { value: "Espacio Comun", label: "Espacio Común" },
];

// Estados editables: solo los que se pueden seleccionar manualmente
const ESTADOS_EDITABLES_LOTE = [
  { value: "Disponible", label: "Disponible" },
  { value: "No Disponible", label: "No Disponible" },
  { value: "Vendido", label: "Vendido" },
];

const SUBESTADOS = [
  { value: "No Construido", label: "No Construido" },
  { value: "En Construccion", label: "En Construcción" },
  { value: "Construido", label: "Construido" },
];

// Estados derivados (NO editables manualmente) - ALQUILADO ya no es estado derivado
const ESTADOS_DERIVADOS = ["Reservado", "En Promoción", "Con Prioridad"];

// Listado de calles disponibles (enum NombreCalle del backend)
const CALLES_OPTIONS = [
  { value: "REINAMORA", label: "REINAMORA" },
  { value: "MACA", label: "MACA" },
  { value: "ZORZAL", label: "ZORZAL" },
  { value: "CAUQUEN", label: "CAUQUEN" },
  { value: "ALONDRA", label: "ALONDRA" },
  { value: "JACANA", label: "JACANA" },
  { value: "TACUARITO", label: "TACUARITO" },
  { value: "JILGUERO", label: "JILGUERO" },
  { value: "GOLONDRINA", label: "GOLONDRINA" },
  { value: "CALANDRIA", label: "CALANDRIA" },
  { value: "AGUILAMORA", label: "AGUILAMORA" },
  { value: "LORCA", label: "LORCA" },
  { value: "MILANO", label: "MILANO" },
];

const LABELS = [
  "ID",
  "N° DE PARTIDO",
  "N° DE PARTIDA",
  "TIPO",
  "ESTADO",
  "SUB-ESTADO",
  "SUPERFICIE",
  "PRECIO",
  "PROPIETARIO",
  "COPROPIETARIOS",
  "UBICACIÓN",
  "OCUPACIÓN",
  "DEUDA",
  "DESCRIPCIÓN",
];

const FROM_PRISMA_MAP = {
  LOTE_VENTA: "Lote Venta",
  ESPACIO_COMUN: "Espacio Comun",
  DISPONIBLE: "Disponible",
  RESERVADO: "Reservado",
  VENDIDO: "Vendido",
  NO_DISPONIBLE: "No Disponible",
  EN_PROMOCION: "En Promoción",
  CON_PRIORIDAD: "Con Prioridad",
  EN_CONSTRUCCION: "En Construccion",
  NO_CONSTRUIDO: "No Construido",
  CONSTRUIDO: "Construido",
};

const OCUPACION_OPTIONS = [
  { value: "NO_ALQUILADO", label: "No alquilado" },
  { value: "ALQUILADO", label: "Alquilado" },
];

const toFriendly = (value) => {
  if (value == null) return "";
  return FROM_PRISMA_MAP[value] || value;
};

const buildInitialForm = (lot) => {
  if (!lot) {
    return {
      id: "",
      tipo: "",
      estado: "",
      subestado: "",
      numPartido: "",
      partida: "",
      propietarioId: "",
      copropietarioIds: [],
      superficie: "",
      precio: "",
      ocupacion: "NO_ALQUILADO",
      deuda: false,
      descripcion: "",
      ubicacionId: "",
      ubicacionCalle: "",
      ubicacionNumero: "",
      nombreEspacioComun: "",
      capacidad: "",
      images: [],
    };
  }

  const propietario = lot?.propietario || lot?.owner || lot?.Propietario || {};
  // Preferir inquilino de alquilerActivo si existe
  const inquilino = lot?.alquilerActivo?.inquilino || lot?.inquilino || {};
  const ubicacion = lot?.ubicacion ?? {};

  // Calcular ocupación inicial
  let ocupacionInicial = "NO_ALQUILADO";
  if (lot?.ocupacion === 'ALQUILADO' || lot?.alquilerActivo || (lot?.alquiler === true && lot?.inquilinoId)) {
    ocupacionInicial = "ALQUILADO";
  }

  // Obtener inquilinoId (preferir alquilerActivo)
  const inquilinoId = lot?.alquilerActivo?.inquilino?.id || lot?.alquilerActivo?.inquilinoId || lot?.inquilinoId || inquilino?.id || "";

  return {
    id: lot.id ?? "",
    tipo: toFriendly(lot?.tipo),
    estado: toFriendly(lot?.estado ?? lot?.status),
    subestado: toFriendly(lot?.subestado ?? lot?.subStatus),
    numPartido: lot?.numPartido ?? "",
    partida: lot?.partida ?? "",
    propietarioId: lot?.propietarioId ?? propietario?.id ?? "",
    // #427: null si el lote cargado no informa sus copropietarios (el selector queda deshabilitado y
    // el payload no los envía: el backend reemplaza el conjunto completo).
    copropietarioIds: Array.isArray(lot?.copropietarios)
      ? normalizarCopropietarioIds(lot.copropietarios.map((c) => c?.id))
      : null,
    inquilinoId: inquilinoId,
    superficie: lot?.superficie ?? lot?.surface ?? "",
    precio: lot?.precio ?? lot?.price ?? "",
    ocupacion: ocupacionInicial,
    deuda: Boolean(lot?.deuda),
    descripcion: lot?.descripcion ?? lot?.description ?? "",
    ubicacionId: lot?.ubicacionId ?? ubicacion?.id ?? "",
    ubicacionCalle: ubicacion?.calle ?? ubicacion?.nombre ?? "",
    ubicacionNumero: ubicacion?.numero ?? "",
    nombreEspacioComun: lot?.nombreEspacioComun ?? "",
    capacidad: lot?.capacidad ?? "",
    images: [], // Siempre inicializar vacío, se cargan desde el backend
  };
};

/**
 * Referencia de la sesión de edición (#396, PR #426): el lote que inicializó el formulario y los
 * valores con que lo inicializó. El payload se arma contra ella (campos modificados, valores
 * esperados, alquiler activo y ubicación), nunca contra un `detalle` más nuevo que el formulario no
 * muestra: si no, un dato fresco se leería como un cambio que el usuario no hizo.
 */
const crearReferencia = (lot) => ({ lote: lot, inicial: buildInitialForm(lot) });

/** El usuario no modificó ningún campo (las imágenes se cargan aparte y no cuentan). */
const formularioSinCambios = (form, inicial) =>
  [...new Set([...Object.keys(form), ...Object.keys(inicial)])]
    .filter((k) => k !== "images")
    .every((k) => String(form[k] ?? "") === String(inicial[k] ?? ""));

export default function LoteEditarCard({
  open,
  onCancel,
  onSaved,
  lote,
  loteId,
  lotes,
}) {
  const { success, error: showError } = useToast();
  const { user } = useAuth();
  const puedeVerDeuda = canSeeDeuda(user);
  // TECNICO solo edita subestado y superficie (el backend descarta el resto): lo demás queda en solo lectura.
  const puedeEditarComercial = canEditLoteComercial(user);
  const roClass = puedeEditarComercial ? "" : " is-readonly is-locked";
  const [detalle, setDetalle] = useState(lote || null);
  const [loadingDetalle, setLoadingDetalle] = useState(false);
  const [form, setForm] = useState(buildInitialForm(lote));
  const [referencia, setReferencia] = useState(() => crearReferencia(lote || null));
  // Id del lote de la sesión abierta (null con el editor cerrado).
  const sesionRef = useRef(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [fracciones, setFracciones] = useState([]);
  const [loadingFracciones, setLoadingFracciones] = useState(false);
  const [showSuccess, setShowSuccess] = useState(false);
  const [ventaAsociada, setVentaAsociada] = useState(null);
  const [archivosParaBorrar, setArchivosParaBorrar] = useState([]);
  const [personas, setPersonas] = useState([]);
  const [loadingPersonas, setLoadingPersonas] = useState(false);
  const [errors, setErrors] = useState({});

  // Cargar personas al abrir
  useEffect(() => {
    if (!open) return;
    if (personas.length > 0) return;
    setLoadingPersonas(true);
    (async () => {
      try {
        const resp = await getAllPersonas({});
        const personasData = resp?.personas ?? (Array.isArray(resp) ? resp : []);
        setPersonas(Array.isArray(personasData) ? personasData : []);
      } catch (err) {
        console.error("Error cargando personas:", err);
        setPersonas([]);
      } finally {
        setLoadingPersonas(false);
      }
    })();
  }, [open, personas.length]);

  // Validación solo al guardar, no en tiempo real

  const computedLabelWidth = useMemo(() => {
    const longest = Math.max(...LABELS.map((l) => l.length));
    return Math.min(260, Math.max(160, Math.round(longest * 8.2) + 22));
  }, []);

  // Opciones de estado: incluir estado actual si es derivado (no editable) para mostrarlo
  const opcionesEstado = useMemo(() => {
    const estadoActual = form.estado;
    const esEditable = ESTADOS_EDITABLES_LOTE.some(e => e.value === estadoActual);
    
    // Si el estado actual no es editable, agregarlo temporalmente para mostrarlo (pero readonly)
    if (estadoActual && !esEditable) {
      return [{ value: estadoActual, label: estadoActual }, ...ESTADOS_EDITABLES_LOTE];
    }
    
    return ESTADOS_EDITABLES_LOTE;
  }, [form.estado]);

  // Determinar si el estado actual es derivado (readonly)
  const estadoEsDerivado = useMemo(() => {
    return ESTADOS_DERIVADOS.includes(form.estado);
  }, [form.estado]);

  // Mensaje tooltip para estado derivado
  const getTooltipEstadoDerivado = () => {
    const estado = form.estado;
    if (estado === "Reservado") return "Este estado se gestiona desde el módulo de Reservas.";
    if (estado === "En Promoción") return "Este estado se gestiona desde el módulo de Promociones.";
    if (estado === "Con Prioridad") return "Este estado se gestiona desde el módulo de Prioridades.";
    return "Este estado se gestiona desde su módulo correspondiente.";
  };

  // Ocupación: en un lote No Disponible no se alquila ni se cambia de inquilino, pero el alquiler
  // que ya tenía se conserva y se puede finalizar.
  const { puedeAlquilar, ocupacionEditable, inquilinoEditable } = controlesOcupacion({
    puedeEditarComercial,
    estado: form.estado,
    alquiladoAlAbrir: referencia.inicial.ocupacion === "ALQUILADO",
  });

  // Formatear ID del lote
  const loteDisplayId = useMemo(() => {
    if (!detalle) return "—";
    return getLoteIdFormatted(detalle) || "—";
  }, [detalle]);

  const fallbackDetalle = useMemo(() => {
    if (lote) return lote;
    if (loteId != null && Array.isArray(lotes)) {
      return lotes.find((l) => `${l.id}` === `${loteId}`) || null;
    }
    return null;
  }, [lote, loteId, lotes]);

  useEffect(() => {
    if (fallbackDetalle) setDetalle(fallbackDetalle);
  }, [fallbackDetalle]);

  useEffect(() => {
    if (!open) return;
    if (!detalle && loteId != null && !loadingDetalle) {
      setLoadingDetalle(true);
      (async () => {
        try {
          const resp = await getLoteById(loteId);
          const lot = resp?.data ?? resp ?? null;
          setDetalle(lot);
        } catch (err) {
          console.error("Error obteniendo lote por id:", err);
          setError("No se pudo cargar el lote seleccionado.");
        } finally {
          setLoadingDetalle(false);
        }
      })();
    }
  }, [open, detalle, loteId, loadingDetalle]);

  // Sesión de edición (PR #426). Al abrir o al cambiar de lote, formulario y referencia se inicializan
  // juntos desde el mismo `detalle`. El Dashboard abre el editor con la fila del listado y después
  // fusiona el detalle fresco (misma id, objeto nuevo): mientras el usuario no modificó nada, el
  // formulario y la referencia adoptan juntos ese dato fresco. Si ya modificó algo, se conservan su
  // formulario y la referencia sobre la que editó; un cambio comercial hecho sobre datos viejos lo
  // rechaza el backend (409) con los valores esperados de esa referencia. Nunca se actualiza la
  // referencia sola. `form` y `referencia` se leen sin ser dependencias: el efecto reacciona a la
  // llegada de un detalle nuevo, no a cada tecla.
  useEffect(() => {
    if (!open) {
      sesionRef.current = null;
      return;
    }
    if (!detalle) return;

    const nuevaSesion = sesionRef.current !== String(detalle.id);
    if (!nuevaSesion && (referencia.lote === detalle || !formularioSinCambios(form, referencia.inicial))) return;

    sesionRef.current = String(detalle.id);
    const nueva = crearReferencia(detalle);
    setReferencia(nueva);
    if (nuevaSesion) {
      setForm(nueva.inicial);
      setArchivosParaBorrar([]);
      setError(null);
      setErrors({}); // Limpiar errores de validación al abrir
      setShowSuccess(false);
    } else {
      setForm((prev) => ({ ...nueva.inicial, images: prev.images }));
    }
  }, [detalle, open]);

  useEffect(() => {
    if (!open || !detalle?.id) return;

    let cancelled = false;

    (async () => {
      try {
        const resp = await getArchivosByLote(detalle.id);
        if (cancelled) return;
        
        const archivos = Array.isArray(resp) ? resp : (resp?.archivos ?? resp?.data?.archivos ?? []);
        const imagenes = archivos.filter(a => (a.tipo || "").toUpperCase() === "IMAGEN" && a.id);
        
        const imagenesConUrls = await Promise.all(
          imagenes.map(async (img) => {
            const signedUrl = await getFileSignedUrl(img.id);
            return signedUrl?.startsWith('http') ? { id: img.id, url: signedUrl } : null;
          })
        );
        
        if (cancelled) return;
        
        const imagenesValidas = imagenesConUrls.filter(i => i?.id && i?.url);
        setForm(prev => {
          const existingFiles = (prev.images || []).filter(img => img instanceof File && img.objectURL);
          return { ...prev, images: [...existingFiles, ...imagenesValidas] };
        });
      } catch (err) {
        if (!cancelled) console.error("Error cargando archivos del lote:", err);
      }
    })();

    return () => { cancelled = true; };
  }, [detalle?.id, open]);

  // Venta válida del lote (OPERATIVA y no CANCELADA): habilita el guard de VENDIDO
  useEffect(() => {
    setVentaAsociada(null);
    // La venta solo alimenta la validación de VENDIDO, que aplica a quien edita el estado.
    if (!open || !detalle?.id || !puedeEditarComercial) return;
    let cancelled = false;
    (async () => {
      try {
        const venta = await getVentaAsociadaByLoteId(detalle.id);
        if (!cancelled) setVentaAsociada(venta);
      } catch (err) {
        if (!cancelled) console.error("Error cargando la venta del lote:", err);
      }
    })();
    return () => { cancelled = true; };
  }, [open, detalle?.id, puedeEditarComercial]);

  const updateForm = (patch) => {
    setForm(prev => ({ ...prev, ...patch }));
  };

  // Copropietarios (#427). Se muestran con los datos de la lista de personas o, si no está (p. ej.
  // una persona dada de baja), con los que informó el lote. El principal no se ofrece como copropietario.
  const copropietariosConocidos = Array.isArray(form.copropietarioIds);
  const copropietariosSeleccionados = (form.copropietarioIds || []).map((id) =>
    personas.find((p) => String(p.id) === String(id))
      ?? (referencia.lote?.copropietarios || []).find((c) => String(c?.id) === String(id))
      ?? { id });
  const personasCopropietarias = personas.filter((p) => String(p.id) !== String(form.propietarioId));

  // PR #433: cambiar el principal no conserva al anterior como copropietario. Si el usuario cambió
  // el principal y el anterior no quedó en la lista, se aclara qué personas seguirán como titulares.
  const propietarioAnteriorId = referencia.inicial.propietarioId;
  const propietarioAnteriorQuitado = copropietariosConocidos
    && Boolean(form.propietarioId)
    && String(form.propietarioId) !== String(propietarioAnteriorId ?? "")
    && Boolean(propietarioAnteriorId)
    && !form.copropietarioIds.some((c) => String(c) === String(propietarioAnteriorId));
  const propietarioAnterior = personas.find((p) => String(p.id) === String(propietarioAnteriorId))
    ?? referencia.lote?.propietario;
  const nombrePropietarioAnterior = propietarioAnterior
    ? [propietarioAnterior.nombre, propietarioAnterior.apellido].filter(Boolean).join(" ") || propietarioAnterior.razonSocial || "El propietario anterior"
    : "El propietario anterior";

  // Elegir como principal a un copropietario lo quita de los copropietarios (el backend rechaza que
  // el principal figure en los dos lugares): la edición envía ambos cambios juntos.
  const elegirPropietario = (id) => {
    updateForm({
      propietarioId: id || "",
      ...(copropietariosConocidos && id
        ? { copropietarioIds: form.copropietarioIds.filter((c) => String(c) !== String(id)) }
        : {}),
    });
  };

  // Restablecer descarta lo cargado y toma el detalle vigente como nueva referencia (los dos juntos).
  const reiniciarDesdeDetalle = () => {
    const nueva = crearReferencia(detalle);
    setReferencia(nueva);
    setForm(nueva.inicial);
  };

  const handleReset = () => {
    reiniciarDesdeDetalle();
    setError(null);
    setErrors({}); // Limpiar errores de validación al resetear
    setArchivosParaBorrar([]);
  };

  // Callback para manejar cambios en las imágenes desde el componente reutilizable
  const handleImagesChange = (newImages) => {
    setForm(prev => ({ ...prev, images: newImages }));
  };

  // Callback para manejar IDs de imágenes eliminadas (para borrar del backend)
  const handleDeletedIdsChange = (deletedIds) => {
    setArchivosParaBorrar(deletedIds);
  };

  // #396: solo los campos modificados respecto de la referencia de la sesión, con los valores
  // esperados de los cambios comerciales (ver lotePayload.js).
  const buildPayload = () => construirPayloadLote({
    form,
    inicial: referencia.inicial,
    detalle: referencia.lote,
    puedeEditarComercial,
    puedeVerDeuda,
    estadoEsDerivado,
  });

  const handleSave = async () => {
    if (!detalle?.id) return;
    
    // Partida (#429): solo si se va a enviar; una que ya estaba guardada no impide editar lo demás.
    const errorPartida = validarPartida(buildPayload().partida);
    if (errorPartida) {
      setErrors({ partida: errorPartida });
      return;
    }

    // Validación de la ocupación sobre lo que se va a enviar: un alquiler que ya existía no impide
    // guardar ni pasar el lote a No Disponible; solo pedir uno nuevo en un lote No Disponible.
    const errorOcupacion = puedeEditarComercial ? validarOcupacionAntesDeGuardar(buildPayload(), form) : null;
    if (errorOcupacion) {
      if (errorOcupacion.campo) setErrors({ [errorOcupacion.campo]: errorOcupacion.mensaje });
      else setError(errorOcupacion.mensaje);
      setSaving(false);
      return;
    }
    
    // Limpiar errores de validación si todo está bien
    setErrors({});
    setSaving(true);
    setError(null);
    try {
      const payload = buildPayload();

      // Validación de VENDIDO: solo al elegirlo, y si hay una venta válida (no CANCELADA).
      // El backend aplica la misma regla con el lote bloqueado.
      if (puedeEditarComercial && String(payload.estado || "").toUpperCase() === "VENDIDO") {
        if (!ventaAsociada) {
          setError("No se puede establecer el estado VENDIDO sin una venta registrada para este lote.");
          setSaving(false);
          return;
        }
      }

      // Sin campos modificados no se llama al backend (puede haber solo cambios de imágenes).
      const resp = Object.keys(payload).length > 0 ? await updateLote(detalle.id, payload) : { data: detalle };
      const updated = resp?.data ?? resp ?? {};

      // Subir nuevos archivos
      const newFiles = (form.images || []).filter(img => img instanceof File);
      if (newFiles.length > 0) {
        try {
          await Promise.all(newFiles.map(file => uploadArchivo(file, detalle.id, "IMAGEN")));
        } catch (uploadErr) {
          console.error("Error subiendo imágenes:", uploadErr);
          showError("Se actualizaron datos del lote, pero hubo un error subiendo algunas imágenes");
        }
      }

      // Borrar archivos marcados
      if (archivosParaBorrar.length > 0) {
        const resultados = await Promise.allSettled(archivosParaBorrar.map(id => deleteArchivo(id)));
        const fallidos = resultados.filter(r => r.status === "rejected");
        if (fallidos.length > 0) {
          console.error("Error borrando imágenes:", fallidos.map(r => r.reason));
          showError("Se actualizaron datos del lote, pero no se pudieron borrar algunas imágenes");
        }
      }

      const ordenActual = (form.images || [])
        .filter(img => !(img instanceof File) && img?.id)
        .map(img => img.id);
      
      let imagenesActualizadas = [];
      try {
        const resp = await getArchivosByLote(detalle.id);
        const archivos = Array.isArray(resp) ? resp : (resp?.archivos ?? resp?.data?.archivos ?? []);
        const imagenes = archivos.filter(a => (a.tipo || "").toUpperCase() === "IMAGEN" && a.id);
        
        imagenesActualizadas = await Promise.all(
          imagenes.map(async (img) => {
            const signedUrl = await getFileSignedUrl(img.id);
            return signedUrl?.startsWith('http') ? { id: img.id, url: signedUrl } : null;
          })
        );
        imagenesActualizadas = imagenesActualizadas.filter(i => i?.id && i?.url);
        
        const imagenesMap = new Map(imagenesActualizadas.map(img => [img.id, img]));
        const imagenesOrdenadas = [];
        
        ordenActual.forEach(id => {
          const img = imagenesMap.get(id);
          if (img) {
            imagenesOrdenadas.push(img);
            imagenesMap.delete(id);
          }
        });
        
        imagenesMap.forEach(img => imagenesOrdenadas.push(img));
        imagenesActualizadas = imagenesOrdenadas;
        
        setForm(prev => ({ ...prev, images: imagenesActualizadas }));
      } catch (err) {
        console.error("Error recargando imágenes:", err);
        imagenesActualizadas = (form.images || []).filter(img => !(img instanceof File) && img?.id && img?.url);
        setForm(prev => ({ ...prev, images: imagenesActualizadas }));
      }

      // Datos del backend tras la transacción. PR #426: el PUT informa el alquiler activo resultante
      // (alquilerActivo + ocupacion). Si una respuesta no lo trae, la ausencia no se toma como "sin
      // alquiler": se conserva lo último conocido y la próxima apertura vuelve a pedir el detalle.
      // Convertirla en null hacía que, al reabrir sin recargar, finalizar el alquiler diera 409.
      const informaOcupacion = Object.prototype.hasOwnProperty.call(updated || {}, "alquilerActivo");
      const ocupacionResultante = informaOcupacion
        ? {
            alquilerActivo: updated.alquilerActivo,
            ocupacion: updated.ocupacion ?? (updated.alquilerActivo ? "ALQUILADO" : "NO_ALQUILADO"),
            inquilino: updated.alquilerActivo?.inquilino || updated.inquilino || null,
            inquilinoId: updated.alquilerActivo?.inquilino?.id || updated.inquilinoId || null,
          }
        : {
            alquilerActivo: detalle?.alquilerActivo ?? null,
            ocupacion: detalle?.ocupacion,
            inquilino: detalle?.inquilino ?? null,
            inquilinoId: detalle?.inquilinoId ?? null,
          };
      const enriched = {
        ...(updated || {}),
        images: imagenesActualizadas,
        // Asegurar que el estado viene del backend
        estado: updated?.estado ?? detalle?.estado,
        ...ocupacionResultante,
      };

      setDetalle(enriched);
      onSaved?.(enriched);
      setErrors({}); // Limpiar errores de validación al guardar exitosamente
      setShowSuccess(true);
      setTimeout(() => {
        setShowSuccess(false);
        setSaving(false);
        onCancel?.();
      }, 1500);
    } catch (err) {
      console.error("Error guardando lote:", err);
      setSaving(false);
      // Partida ya usada por otro lote del mismo partido (#429): se corrige en el campo, el formulario no
      // quedó desactualizado.
      if (err?.statusCode === 409 && err.message?.toLowerCase().includes("partida")) {
        setErrors({ partida: err.message });
        return;
      }
      if (err?.statusCode === 409) {
        // El lote cambió desde que se abrió el formulario (#396, PR #433). No se reintenta ni se
        // pisa lo cargado: se trae el detalle vigente para que «Restablecer» lo muestre. Mientras el
        // formulario tenga cambios, la referencia de la sesión sigue siendo la que se editó.
        setError(`${err.message || "El lote cambió desde que abriste el formulario."} Usá «Restablecer» para cargar los datos vigentes.`);
        const id = detalle.id;
        try {
          const resp = await getLoteById(id);
          const fresco = resp?.data ?? resp ?? null;
          if (fresco && sesionRef.current === String(id)) setDetalle(fresco);
        } catch (refreshErr) {
          console.error("Error recargando el lote tras el conflicto:", refreshErr);
        }
        return;
      }
      setError(err?.message || "No se pudo guardar el lote. Intenta nuevamente.");
    }
  };

  if (!open && !showSuccess) return null;

  return (
    <>
      <SuccessAnimation show={showSuccess} message="¡Lote guardado exitosamente!" />

      <EditarBase
        open={open}
        title={`Editar Lote N° ${loteDisplayId}`}
        onCancel={() => { 
          if (showSuccess) return; 
          setSaving(false); 
          setShowSuccess(false);
          setErrors({}); // Limpiar errores al cancelar
          // Resetear formulario y referencia al cancelar para que no persistan cambios no guardados
          if (detalle) reiniciarDesdeDetalle();
          onCancel?.(); 
        }}
        saveButtonText={saving ? "Guardando..." : "Guardar cambios"}
        onSave={handleSave}
        onReset={detalle ? handleReset : undefined}
        saving={saving}
        headerRight={loadingDetalle ? <span className="badge bg-warning text-dark">Cargando...</span> : null}
      >
        {!detalle && (
          <div style={{ padding: "30px 10px" }}>
            <p style={{ margin: 0, color: "#6B7280" }}>
              {loadingDetalle ? "Cargando información del lote..." : "No se encontró información del lote."}
            </p>
          </div>
        )}

        {detalle && (
          <div className="lote-grid" style={{ ["--sale-label-w"]: `${computedLabelWidth}px` }}>
            <div className="lote-data-col">
              <div className="field-row"><div className="field-label">ID</div><div className="field-value is-readonly">{loteDisplayId}</div></div>
              <div className="field-row"><div className="field-label">N° de Partido</div><div className={`field-value p0${roClass}`}><input className="field-input" type="number" inputMode="numeric" value={form.numPartido ?? ""} onChange={(e) => { updateForm({ numPartido: e.target.value }); setErrors((prev) => ({ ...prev, partida: undefined })); }} placeholder="N° de partido" disabled={!puedeEditarComercial} /></div></div>
              <div className={errors.partida ? "hasError" : ""}>
                <div className="field-row"><div className="field-label">N° de Partida</div><div className={`field-value p0${roClass}`}><input className={`field-input ${errors.partida ? "is-invalid" : ""}`} type="text" value={form.partida ?? ""} onChange={(e) => { updateForm({ partida: e.target.value }); setErrors((prev) => ({ ...prev, partida: undefined })); }} placeholder="N° de partida" disabled={!puedeEditarComercial} /></div></div>
                {errors.partida && (
                  <div className="fieldError">{errors.partida}</div>
                )}
              </div>
              <div className="field-row"><div className="field-label">Tipo</div><div className={`field-value p0${roClass}`}><NiceSelect value={form.tipo} options={TIPOS} placeholder="" onChange={(value) => updateForm({ tipo: value, nombreEspacioComun: value === "Espacio Comun" ? form.nombreEspacioComun : "", capacidad: value === "Espacio Comun" ? form.capacidad : "" })} disabled={!puedeEditarComercial} /></div></div>

              {form.tipo === "Espacio Comun" && (
                <>
                  <div className="field-row"><div className="field-label">Nombre del Espacio Común</div><div className={`field-value p0${roClass}`}><input className="field-input" type="text" value={form.nombreEspacioComun ?? ""} onChange={(e) => updateForm({ nombreEspacioComun: e.target.value })} placeholder="Ej. Piscina" disabled={!puedeEditarComercial} /></div></div>
                  <div className="field-row"><div className="field-label">Capacidad</div><div className={`field-value p0${roClass}`}><input className="field-input" type="number" inputMode="numeric" value={form.capacidad ?? ""} onChange={(e) => updateForm({ capacidad: e.target.value })} placeholder="Ej. 100" disabled={!puedeEditarComercial} /></div></div>
                </>
              )}

              <div className="field-row">
                <div className="field-label">
                  Estado
                </div>
                <div className={`field-value p0${roClass}`} style={{ position: "relative" }}>
                  <NiceSelect 
                    value={form.estado} 
                    options={opcionesEstado} 
                    placeholder="" 
                    onChange={(value) => updateForm({ estado: value })} 
                    disabled={estadoEsDerivado || !puedeEditarComercial}
                  />
                  {estadoEsDerivado && (
                    <span
                      className="propietario-info-icon-inline estado-tooltip-icon"
                      data-tooltip={getTooltipEstadoDerivado()}
                    >
                      <Info size={14} />
                    </span>
                  )}
                </div>
              </div>
              <div className="field-row"><div className="field-label">Sub-Estado</div><div className="field-value p0"><NiceSelect value={form.subestado} options={SUBESTADOS} placeholder="" onChange={(value) => updateForm({ subestado: value })} /></div></div>
              <div className="field-row"><div className="field-label">Superficie</div><div className="field-value p0"><input className="field-input" type="number" inputMode="decimal" value={form.superficie ?? ""} onChange={(e) => updateForm({ superficie: e.target.value })} placeholder="m²" /></div></div>
              <div className="field-row"><div className="field-label">Precio</div><div className={`field-value p0${roClass}`}><input className="field-input" type="number" inputMode="decimal" value={form.precio ?? ""} onChange={(e) => updateForm({ precio: e.target.value })} placeholder="USD" disabled={!puedeEditarComercial} /></div></div>
              
              <PersonaSearchSelect
                label="Propietario"
                value={form.propietarioId}
                onSelect={elegirPropietario}
                personas={personas}
                loading={loadingPersonas}
                placeholder="Buscar por nombre, apellido o DNI"
                tooltipText={
                  copropietariosConocidos
                    ? "Si no aparece en la lista, primero registrá a la persona en el módulo Personas."
                    : "No se pudieron cargar los copropietarios del lote; reabrí el editor para cambiar la titularidad."
                }
                disabled={!puedeEditarComercial || !copropietariosConocidos}
              />
              {propietarioAnteriorQuitado && (
                <div className="field-row">
                  <div className="field-label" />
                  <div className="field-value" role="note" style={{ fontSize: 12.5, color: "#92400E" }}>
                    {nombrePropietarioAnterior} dejará de ser titular del lote. Para conservarlo, agregalo como copropietario.
                  </div>
                </div>
              )}

              <CompradoresMultiSelect
                label="Copropietarios"
                value={copropietariosSeleccionados}
                personas={personasCopropietarias}
                onAdd={(p) => updateForm({ copropietarioIds: [...(form.copropietarioIds || []), Number(p.id)] })}
                onRemove={(id) => updateForm({ copropietarioIds: (form.copropietarioIds || []).filter((c) => String(c) !== String(id)) })}
                disabled={!puedeEditarComercial || !copropietariosConocidos}
                tooltipReadOnly={
                  !copropietariosConocidos
                    ? "No se pudieron cargar los copropietarios del lote; reabrí el editor para modificarlos."
                    : null
                }
                removeTitle="Quitar copropietario"
                placeholderVacio="Agregar copropietario (opcional)"
                placeholderOtro="Agregar otro copropietario…"
                emptyText="Sin copropietarios"
              />

              <div className="field-row"><div className="field-label">Calle</div><div className={`field-value p0${roClass}`}><NiceSelect value={form.ubicacionCalle ?? ""} options={CALLES_OPTIONS} placeholder="Seleccionar calle" onChange={(value) => updateForm({ ubicacionCalle: value || "" })} disabled={!puedeEditarComercial} /></div></div>
              <div className="field-row"><div className="field-label">Número</div><div className={`field-value p0${roClass}`}><input className="field-input" type="number" inputMode="numeric" value={form.ubicacionNumero ?? ""} onChange={(e) => updateForm({ ubicacionNumero: e.target.value })} placeholder="Ej. 202" disabled={!puedeEditarComercial} /></div></div>
              
              <div className="field-row">
                <div className="field-label">Ocupación</div>
                <div className={`field-value p0${roClass}`}>
                  <NiceSelect 
                    value={form.ocupacion} 
                    options={OCUPACION_OPTIONS} 
                    placeholder="Seleccionar ocupación" 
                    onChange={(value) => {
                      // Prevenir cambio a ALQUILADO si no puede alquilar
                      if (value === "ALQUILADO" && !puedeAlquilar) {
                        return;
                      }
                      updateForm({ 
                        ocupacion: value || "NO_ALQUILADO",
                        // Si se cambia a NO_ALQUILADO, limpiar inquilinoId
                        inquilinoId: value === "ALQUILADO" ? form.inquilinoId : ""
                      });
                      // Limpiar errores al cambiar ocupación
                      setErrors(prev => {
                        const newErrors = { ...prev };
                        delete newErrors.inquilinoId;
                        return newErrors;
                      });
                    }}
                    disabled={!ocupacionEditable}
                  />
                </div>
              </div>

              {form.ocupacion === "ALQUILADO" && (
                <div className={errors.inquilinoId ? "hasError" : ""}>
                  <PersonaSearchSelect
                    label="Inquilino"
                    value={form.inquilinoId}
                    onSelect={(id) => {
                      updateForm({ inquilinoId: id || "" });
                      // Limpiar error cuando se selecciona un inquilino
                      if (id) {
                        setErrors(prev => {
                          const newErrors = { ...prev };
                          delete newErrors.inquilinoId;
                          return newErrors;
                        });
                      }
                    }}
                    personas={personas}
                    loading={loadingPersonas}
                    placeholder="Buscar por nombre, apellido o DNI"
                    tooltipText="Para elegir un inquilino, la persona debe existir como cliente previamente."
                    error={errors.inquilinoId ? true : false}
                    disabled={!inquilinoEditable}
                  />
                  {errors.inquilinoId && (
                    <div className="fieldError">{errors.inquilinoId}</div>
                  )}
                </div>
              )}
              {puedeVerDeuda && (
                <div className="field-row"><div className="field-label">Deuda</div><div className="field-value boolean-value"><input type="checkbox" checked={form.deuda} onChange={(e) => updateForm({ deuda: e.target.checked })} /><span>{form.deuda ? "Sí" : "No"}</span></div></div>
              )}
            </div>

            <div className="lote-media-col">
              {/* Reutilizamos el mismo componente de subida de imágenes en Crear y Editar lote
                  para garantizar un comportamiento consistente. */}
              <LoteImageUploader
                images={form.images || []}
                onChange={handleImagesChange}
                onDeletedIdsChange={handleDeletedIdsChange}
                inputId="file-input-lote-editar"
                canDelete={canDeleteArchivo(user)}
              />

              <div className="lote-description">
                <span className="lote-description__icon">ℹ️</span>
                <div className="lote-description__body">
                  <strong style={puedeEditarComercial ? undefined : { opacity: 0.55 }}>Descripción</strong>
                  <textarea style={{ margin: "8px 0 0", width: "100%", minHeight: "80px", padding: "8px", border: "1px solid #d1d5db", borderRadius: "6px", fontSize: "14px", fontFamily: "inherit", resize: "vertical", ...(puedeEditarComercial ? {} : { background: "#f3f4f6", color: "#9ca3af", WebkitTextFillColor: "#9ca3af", cursor: "not-allowed" }) }} value={form.descripcion ?? ""} onChange={(e) => updateForm({ descripcion: e.target.value })} placeholder="Notas relevantes del lote…" disabled={!puedeEditarComercial} />
                </div>
              </div>

              <div className="lote-doc-buttons" style={{ display: "flex", flexWrap: "wrap", gap: "8px" }}>
                <button type="button" className="lote-doc-button" disabled style={{ flex: "1 1 100%" }}>Escritura</button>
                <button type="button" className="lote-doc-button" disabled style={{ flex: "1 1 calc(50% - 4px)" }}>Boleto CompraVenta</button>
                <button type="button" className="lote-doc-button" disabled style={{ flex: "1 1 calc(50% - 4px)" }}>Planos</button>
              </div>
            </div>
          </div>
        )}

        {error && <div style={{ marginTop: 18, padding: "10px 14px", borderRadius: 10, background: "#fee2e2", color: "#991b1b", fontSize: 13.5 }}>{error}</div>}
      </EditarBase>
    </>
  );
}
