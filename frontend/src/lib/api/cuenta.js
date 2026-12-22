// src/lib/api/cuenta.js
// Adapter de Mi cuenta (D4.3C): la cuenta de la sesión. Contrato en Backend/documents/documentacionApi.yaml;
// reglas en docs/architecture/identidad-y-acceso.md ("Implementado en D4.3C").
//
// - Usa solo http() (D4.2): mismo origen, cookie de sesión y cabecera CSRF. Un 401 lo resuelve http() cerrando
//   la sesión local; acá se propaga sin otro tratamiento.
// - Cada respuesta se lee entera dentro de withCurrentSession: la de una sesión que cambió mientras llegaba se
//   descarta con AbortError.
// - Los errores llevan `status`, `code`, el mensaje del backend (ya en español) y `campos` (errores de
//   validación por campo). `sinRespuesta`: no se sabe si el servidor ejecutó el pedido.
// - Las contraseñas viajan solo en el body del POST: no se guardan ni se registran.

import { http, withCurrentSession } from "../http/http";

const BASE = "/cuenta";

const SIN_CONEXION = "No se pudo conectar con el servidor. Revisá tu conexión e intentá de nuevo.";
const SIN_SERVICIO = "El servidor no pudo completar la operación. Intentá de nuevo en unos minutos.";
const PERFIL_INCIERTO = "No se pudo confirmar si se guardó tu nombre. Podés volver a intentarlo: si ya se guardó, no cambia nada.";
const PASSWORD_INCIERTA = "No se pudo confirmar si la contraseña cambió.";

const POR_ESTADO = {
  400: "Revisá los datos ingresados.",
  403: "El servidor rechazó el pedido por seguridad. Recargá la página e intentá de nuevo.",
  404: "No se encontró lo que buscabas.",
  409: "La operación no se pudo completar porque algo cambió mientras se procesaba. Intentá de nuevo.",
  429: "Hubo demasiados pedidos. Esperá un momento e intentá de nuevo.",
};

function errorDeCuenta(status, message, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra });
}

function retryAfter(res) {
  const segundos = Number(res.headers.get("Retry-After"));
  return segundos > 0 ? segundos : null;
}

function errorDeRespuesta(res, json) {
  if (res.status >= 500) return errorDeCuenta(res.status, SIN_SERVICIO);
  const campos = {};
  for (const { field, message } of Array.isArray(json?.errors) ? json.errors : []) {
    if (field && message) campos[field.split(".")[0]] = message;
  }
  const detalle = Object.values(campos).join(". ");
  const message = (res.status === 400 && detalle) || json?.message || POR_ESTADO[res.status] || SIN_SERVICIO;
  const extra = { code: json?.code, campos };
  if (res.status === 429) extra.retryAfterSeconds = retryAfter(res);
  return errorDeCuenta(res.status, message, extra);
}

/** Solicitud completa (status y cuerpo) de la sesión con la que salió. */
function pedir(path, opts = {}) {
  return withCurrentSession(async () => {
    let res;
    try {
      res = await http(path, opts);
    } catch (error) {
      // 401 (sesión cerrada por http) y AbortError (cancelada o de otra sesión) los resuelve quien llamó.
      if (error?.status === 401 || error?.name === "AbortError") throw error;
      throw errorDeCuenta(0, SIN_CONEXION, { sinRespuesta: true, cause: error });
    }
    const json = await res.json().catch(() => null);
    if (!res.ok) throw errorDeRespuesta(res, json);
    return { status: res.status, json };
  });
}

const esFecha = (valor) => typeof valor === "string" && !Number.isNaN(Date.parse(valor));

/** Cambia el nombre visible. Devuelve la cuenta como quedó (la misma forma que /auth/me). */
export async function actualizarPerfil({ username }) {
  const { json } = await pedir(`${BASE}/perfil`, { method: "PATCH", body: { username } });
  const user = json?.data?.user;
  // Un 2xx sin la cuenta no confirma el cambio; reintentarlo no tiene efectos de más.
  if (!user?.id || !user.role || typeof user.username !== "string") {
    throw errorDeCuenta(200, PERFIL_INCIERTO, { resultadoIncierto: true });
  }
  return user;
}

/**
 * Cambia la propia contraseña. Si resuelve, el backend ya cerró todas las sesiones de la cuenta (también la
 * de este pedido) y borró la cookie.
 *
 * `resultadoIncierto`: no hubo respuesta, llegó un 5xx o un 2xx ilegible. Un proxy puede responder 5xx con el
 * cambio ya aplicado, así que no se afirma que falló: lo resuelve GET /auth/me (si la sesión sigue abierta, el
 * cambio no se aplicó todavía). Nunca se reintenta solo.
 */
export async function cambiarPassword({ passwordActual, passwordNueva }) {
  let respuesta;
  try {
    respuesta = await pedir(`${BASE}/password`, { method: "POST", body: { passwordActual, passwordNueva } });
  } catch (error) {
    if (error?.sinRespuesta || error?.status >= 500) throw Object.assign(error, { resultadoIncierto: true });
    throw error;
  }
  const { status, json } = respuesta;
  if (status !== 200 || json?.success !== true) {
    throw errorDeCuenta(status, PASSWORD_INCIERTA, { resultadoIncierto: true });
  }
}

function esSesion(s) {
  return Number.isInteger(s?.id)
    && typeof s.actual === "boolean"
    && [s.createdAt, s.lastActivityAt, s.expiresAt, s.venceAt].every(esFecha)
    && (s.dispositivo === null || typeof s.dispositivo === "string");
}

/** Sesiones vigentes de la cuenta, en el orden del backend. Exactamente una es la actual. */
export async function listarSesiones({ signal } = {}) {
  const { json } = await pedir(`${BASE}/sesiones`, { signal });
  const sesiones = json?.data?.sesiones;
  if (!Array.isArray(sesiones) || !sesiones.every(esSesion) || sesiones.filter((s) => s.actual).length !== 1) {
    throw errorDeCuenta(200, SIN_SERVICIO);
  }
  // Solo los campos del contrato.
  return sesiones.map(({ id, createdAt, lastActivityAt, expiresAt, venceAt, dispositivo, actual }) => (
    { id, createdAt, lastActivityAt, expiresAt, venceAt, dispositivo, actual }
  ));
}

/**
 * Cierra otra sesión de la cuenta. `revocada: false` si ya estaba cerrada o vencida (idempotente). Un 404:
 * no existe. La actual responde 409 SESION_ACTUAL: se cierra con el logout.
 */
export async function revocarSesion(id) {
  if (!Number.isInteger(id) || id <= 0) throw new Error(`Id de sesión inválido: ${id}`);
  const { json } = await pedir(`${BASE}/sesiones/${id}/revocar`, { method: "PATCH" });
  const revocada = json?.data?.revocada;
  if (typeof revocada !== "boolean") throw errorDeCuenta(200, SIN_SERVICIO);
  return { revocada };
}

/** Cierra todas las sesiones vigentes menos la actual. Devuelve cuántas cerró (0 no es un error). */
export async function revocarOtrasSesiones() {
  const { json } = await pedir(`${BASE}/sesiones/revocar-otras`, { method: "PATCH" });
  const revocadas = json?.data?.revocadas;
  if (!Number.isInteger(revocadas) || revocadas < 0) throw errorDeCuenta(200, SIN_SERVICIO);
  return { revocadas };
}
