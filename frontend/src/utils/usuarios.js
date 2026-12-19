// Reglas de presentación del módulo Usuarios. Reflejan el contrato del backend (D4.1 y D4.3A):
// docs/architecture/identidad-y-acceso.md y documentacionApi.yaml.

export const ROL_LABELS = {
  ADMINISTRADOR: "Administrador",
  GESTOR: "Gestor",
  TECNICO: "Técnico",
  INMOBILIARIA: "Inmobiliaria",
};

export const ESTADO_LABELS = {
  ACTIVO: "Activo",
  PENDIENTE_ACTIVACION: "Pendiente de activación",
  INACTIVO: "Inactivo",
};

export const ROLES = Object.keys(ROL_LABELS);
export const ESTADOS = Object.keys(ESTADO_LABELS);

// Vigencia que fija el backend para cada enlace (enlaceAcceso.service). Solo informativa, antes de
// generarlo: el vencimiento que se muestra después es el expiresAt de la respuesta.
export const ENLACES = {
  ACTIVACION: {
    titulo: "Enlace de activación",
    accion: "Generar enlace de activación",
    boton: "Generar enlace de activación",
    vigencia: "48 horas",
    ruta: "/activar",
    finalidad: "Permite que la persona elija su contraseña y active la cuenta.",
  },
  RECUPERACION: {
    titulo: "Enlace de recuperación",
    accion: "Recuperar acceso",
    boton: "Generar enlace de recuperación",
    vigencia: "30 minutos",
    ruta: "/recuperar",
    finalidad: "Permite que la persona elija una contraseña nueva.",
  },
};

// Forma de la credencial de un enlace: 32 bytes en base64url (Backend/src/utils/credencial.ts).
const FORMATO_CREDENCIAL = /^[A-Za-z0-9_-]{43}$/;

/** Si el valor tiene la forma de una credencial de enlace. Lo que no la tiene no se envía ni se arma. */
export const esCredencialDeEnlace = (valor) => typeof valor === "string" && FORMATO_CREDENCIAL.test(valor);

/**
 * Enlace que se entrega al titular: el origen de esta aplicación, la ruta fija del tipo y la credencial en el
 * fragmento, que el navegador no envía a ningún servidor (ni en logs, ni en Referer). Nada sale de datos del
 * usuario ni de la respuesta salvo el token, que se valida antes de usarlo.
 */
export function urlDeEnlace(tipo, token) {
  if (!ENLACES[tipo] || !esCredencialDeEnlace(token)) throw new Error("Enlace inválido");
  const url = new URL(ENLACES[tipo].ruta, window.location.origin);
  url.hash = new URLSearchParams({ token }).toString();
  return url.href;
}

/** Credencial del fragmento de la URL actual (#token=…), o null si no hay. No la valida. */
export function tokenDelFragmento(hash) {
  const valor = new URLSearchParams(String(hash ?? "").replace(/^#/, "")).get("token");
  return valor || null;
}

export const rolLabel = (rol) => ROL_LABELS[rol] ?? rol ?? "—";
export const estadoLabel = (estado) => ESTADO_LABELS[estado] ?? estado ?? "—";

export function fmtFechaHora(valor) {
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return "—";
  // Mismo formato que la fecha y hora de los documentos (DocumentoVerCard).
  return d.toLocaleString("es-AR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export function fmtFecha(valor) {
  const d = new Date(valor);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleDateString("es-AR");
}

/** Iniciales para el avatar: dos letras del nombre visible, o del email si no hay nombre. */
export function iniciales(nombre, email) {
  const base = String(nombre || email || "?").trim();
  const partes = base.split(/[\s._-]+/).filter(Boolean);
  const letras = partes.length > 1 ? partes[0][0] + partes[1][0] : base.slice(0, 2);
  return letras.toUpperCase();
}

/**
 * La cuenta no puede entrar ni usar enlaces aunque su estado sea ACTIVO: su inmobiliaria está dada de baja
 * (RN-010). Lo informa la propia cuenta (inmobiliaria.estadoOperativo), sin consultar el catálogo.
 */
export function bloqueadaPorInmobiliaria(usuario) {
  return usuario?.inmobiliaria?.estadoOperativo === "ELIMINADO";
}

/**
 * Texto de acceso de la ficha: combina el estado de la cuenta con la baja de su inmobiliaria.
 * No introduce un estado nuevo: ACTIVO con inmobiliaria de baja sigue siendo ACTIVO, sin poder entrar.
 */
export function textoDeAcceso(usuario, inmobiliariaDeBaja = bloqueadaPorInmobiliaria(usuario)) {
  if (usuario?.estado === "INACTIVO") {
    return "No puede iniciar sesión. Reactivarla no recupera sesiones ni enlaces anteriores.";
  }
  if (inmobiliariaDeBaja) {
    return "No puede iniciar sesión mientras su inmobiliaria esté dada de baja.";
  }
  if (usuario?.estado === "PENDIENTE_ACTIVACION") {
    return "Todavía no eligió su contraseña. Generá un enlace de activación y compartilo con la persona.";
  }
  if (usuario?.estado === "ACTIVO") {
    return "Puede iniciar sesión. Si olvidó su contraseña, generá un enlace de recuperación.";
  }
  return "";
}

/**
 * Opciones del filtro por inmobiliaria: el catálogo de operativas más las de las cuentas, que incluyen a
 * las dadas de baja (el catálogo solo trae operativas). Formato del catálogo: { id, nombre, estado }.
 */
export function inmobiliariasParaFiltro(catalogo = [], usuarios = []) {
  const porId = new Map(catalogo.map((i) => [i.id, i]));
  for (const { inmobiliaria: i } of usuarios) {
    if (i && !porId.has(i.id)) porId.set(i.id, { id: i.id, nombre: i.nombre, estado: i.estadoOperativo });
  }
  return [...porId.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}

/**
 * Acciones sobre una cuenta, según su estado y si quien opera puede administrarla. Ver siempre se puede.
 * No depende de si hay un enlace vigente: el backend no lo informa.
 */
export function accionesDeCuenta(usuario, { puedeAdministrar, inmobiliariaDeBaja }) {
  if (!puedeAdministrar) return ["ver"];
  const puedeEmitir = !inmobiliariaDeBaja;
  switch (usuario.estado) {
    case "PENDIENTE_ACTIVACION":
      return ["ver", "editar", ...(puedeEmitir ? ["ACTIVACION"] : []), "invalidar", "desactivar"];
    case "ACTIVO":
      return ["ver", "editar", ...(puedeEmitir ? ["RECUPERACION"] : []), "invalidar", "desactivar"];
    case "INACTIVO":
      return ["ver", "editar", "reactivar"];
    default:
      return ["ver"];
  }
}
