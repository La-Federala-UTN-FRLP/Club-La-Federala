// Payload de PUT /lotes/:id desde el editor de lotes (#396).
//
// El editor manda solo los campos que el usuario cambió respecto de lo que vio al abrir el
// formulario (`inicial`). Un campo que no tocó no se envía: si otra operación cambió el lote
// mientras tanto (reserva, venta, promoción, prioridad, alquiler), no se pisa con el valor viejo.
// Para los cambios comerciales intencionales (estado, precio, ocupación) y de titularidad
// (propietario principal, copropietarios) manda además el valor que vio (estadoEsperado,
// precioEsperado, alquilerActivoEsperadoId, propietarioEsperadoId, copropietarioIdsEsperados): si
// ya no es el vigente, el backend responde 409 sin escribir nada.

export const toNumberOrNull = (val) => {
  if (val === "" || val === null || val === undefined) return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
};

/**
 * IDs de copropietarios normalizados (#427): números, sin repetidos y ordenados. El orden no es un
 * cambio. null/undefined (lote que no informó sus copropietarios) se conserva como null.
 */
export const normalizarCopropietarioIds = (ids) => {
  if (!Array.isArray(ids)) return null;
  return [...new Set(ids.map(toNumberOrNull).filter((id) => id != null && id > 0))].sort((a, b) => a - b);
};

const texto = (v) => (v === null || v === undefined ? "" : String(v).trim());
const cambio = (a, b) => texto(a) !== texto(b);
const cambioNumero = (a, b) => toNumberOrNull(a) !== toNumberOrNull(b);

/**
 * @param {object} p
 * @param {object} p.form      Valores actuales del formulario.
 * @param {object} p.inicial   Valores del formulario al abrirse (buildInitialForm del lote cargado).
 * @param {object} p.detalle   Lote cargado (ubicación y alquiler activo vigentes al abrir).
 * @param {boolean} p.puedeEditarComercial  false para TECNICO: solo subestado y superficie.
 * @param {boolean} p.puedeVerDeuda
 * @param {boolean} p.estadoEsDerivado  El estado del formulario es Reservado, En Promoción o Con Prioridad.
 */
export function construirPayloadLote({ form, inicial, detalle, puedeEditarComercial, puedeVerDeuda, estadoEsDerivado }) {
  const payload = {};

  if (cambio(form.subestado, inicial.subestado) && form.subestado) payload.subestado = form.subestado;
  const superficie = toNumberOrNull(form.superficie);
  if (cambioNumero(form.superficie, inicial.superficie) && superficie != null && superficie >= 0) payload.superficie = superficie;

  // TECNICO: solo subestado y superficie (el backend rechaza cualquier otro campo).
  if (!puedeEditarComercial) return payload;

  if (cambio(form.tipo, inicial.tipo) && form.tipo) payload.tipo = form.tipo;

  // Estado: solo si el usuario eligió otro estado editable.
  if (form.estado && !estadoEsDerivado && cambio(form.estado, inicial.estado)) {
    payload.estado = form.estado;
    if (inicial.estado) payload.estadoEsperado = inicial.estado;
  }

  const numPartido = toNumberOrNull(form.numPartido);
  if (cambioNumero(form.numPartido, inicial.numPartido) && numPartido != null) payload.numPartido = numPartido;

  // Partida inmobiliaria (#429): vaciarla la borra (null).
  if (cambio(form.partida, inicial.partida)) payload.partida = texto(form.partida) || null;

  const precio = toNumberOrNull(form.precio);
  if (cambioNumero(form.precio, inicial.precio) && precio != null) {
    payload.precio = precio;
    payload.precioEsperado = toNumberOrNull(inicial.precio);
  }

  if (cambio(form.descripcion, inicial.descripcion)) payload.descripcion = form.descripcion ?? "";
  if (puedeVerDeuda && Boolean(form.deuda) !== Boolean(inicial.deuda)) payload.deuda = Boolean(form.deuda);

  // Titularidad (#427, PR #433): propietario principal y copropietarios. El backend reemplaza el
  // conjunto completo, así que se envía solo lo que el usuario cambió, junto con la titularidad que
  // vio al abrir (`inicial`, la referencia de la sesión): si otra operación la cambió, 409 en lugar
  // de borrar en silencio una copropiedad. Si el lote abierto no informaba sus copropietarios (null)
  // no se envía nada de la titularidad: no hay conjunto esperado que informar (el editor deshabilita
  // ambos selectores en ese caso).
  const copropietariosIniciales = normalizarCopropietarioIds(inicial.copropietarioIds);
  const propietarioInicial = toNumberOrNull(inicial.propietarioId);
  if (copropietariosIniciales && propietarioInicial) {
    const propietarioId = toNumberOrNull(form.propietarioId);
    if (propietarioId && propietarioId !== propietarioInicial) payload.propietarioId = propietarioId;

    const copropietarios = normalizarCopropietarioIds(form.copropietarioIds);
    if (copropietarios && copropietarios.join(",") !== copropietariosIniciales.join(",")) {
      payload.copropietarioIds = copropietarios;
    }

    if (payload.propietarioId !== undefined || payload.copropietarioIds !== undefined) {
      payload.propietarioEsperadoId = propietarioInicial;
      payload.copropietarioIdsEsperados = copropietariosIniciales;
    }
  }

  // Ocupación: cambiar de alquilado a no alquilado (o al revés) o de inquilino.
  const cambiaOcupacion = cambio(form.ocupacion, inicial.ocupacion);
  const cambiaInquilino = form.ocupacion === "ALQUILADO" && cambioNumero(form.inquilinoId, inicial.inquilinoId);
  if (form.ocupacion && (cambiaOcupacion || cambiaInquilino)) {
    payload.ocupacion = form.ocupacion;
    if (form.ocupacion === "ALQUILADO") {
      const inquilinoId = toNumberOrNull(form.inquilinoId);
      if (inquilinoId) payload.inquilinoId = inquilinoId;
    }
    payload.alquilerActivoEsperadoId = detalle?.alquilerActivo?.id ?? null;
  }

  // Ubicación: solo si cambió la calle o el número respecto de la ubicación cargada.
  const calleOriginal = detalle?.ubicacion?.calle;
  const numeroOriginal = detalle?.ubicacion?.numero;
  const calleForm = form.ubicacionCalle?.trim() || null;
  const numeroForm = toNumberOrNull(form.ubicacionNumero);
  const calleCambio = calleForm && calleForm !== calleOriginal;
  const numeroCambio = numeroForm != null && numeroForm > 0 && numeroForm !== numeroOriginal;
  if (calleCambio || numeroCambio) {
    if (form.ubicacionId && calleOriginal) {
      // Ubicación existente: el valor que cambió más el original del otro.
      payload.calle = calleForm || calleOriginal;
      const numeroAEnviar = numeroCambio ? numeroForm : (numeroOriginal || null);
      if (numeroAEnviar != null && numeroAEnviar > 0) payload.numeroCalle = numeroAEnviar;
    } else if (calleForm) {
      payload.calle = calleForm;
      if (numeroForm != null && numeroForm > 0) payload.numeroCalle = numeroForm;
    }
  }

  if (form.tipo === "Espacio Comun") {
    const nombre = form.nombreEspacioComun?.trim();
    if (nombre && cambio(form.nombreEspacioComun, inicial.nombreEspacioComun)) payload.nombreEspacioComun = nombre;
    const capacidad = toNumberOrNull(form.capacidad);
    if (cambioNumero(form.capacidad, inicial.capacidad) && capacidad != null && capacidad >= 0) payload.capacidad = capacidad;
  }

  return payload;
}

const esNoDisponible = (estado) => {
  const e = String(estado || "").toUpperCase();
  return e === "NO_DISPONIBLE" || e === "NO DISPONIBLE";
};

/**
 * Validación previa al guardado de la ocupación, sobre lo que realmente se va a enviar. Solo pedir
 * un alquiler (alta o cambio de inquilino) se rechaza en un lote No Disponible: un alquiler que ya
 * existía se conserva y se puede finalizar (disponibilidad y ocupación son independientes).
 * Devuelve { campo, mensaje } o null.
 */
export function validarOcupacionAntesDeGuardar(payload, form) {
  if (payload.ocupacion !== "ALQUILADO") return null;
  if (!form.inquilinoId) {
    return { campo: "inquilinoId", mensaje: "Debes seleccionar un inquilino si la ocupación es Alquilado." };
  }
  if (esNoDisponible(form.estado)) {
    return { campo: null, mensaje: "No se puede alquilar un lote en estado NO DISPONIBLE." };
  }
  return null;
}

/**
 * Controles de ocupación del editor. En un lote No Disponible no se ofrece alquilar ni cambiar de
 * inquilino, pero sí finalizar el alquiler que ya tenía.
 */
export function controlesOcupacion({ puedeEditarComercial, estado, alquiladoAlAbrir }) {
  const puedeAlquilar = !esNoDisponible(estado);
  return {
    puedeAlquilar,
    ocupacionEditable: puedeEditarComercial && (puedeAlquilar || alquiladoAlAbrir),
    inquilinoEditable: puedeEditarComercial && puedeAlquilar,
  };
}

