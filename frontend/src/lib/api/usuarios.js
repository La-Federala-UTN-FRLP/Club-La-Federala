// src/lib/api/usuarios.js
// Adapter de Usuarios: administración de cuentas y emisión de enlaces (D4.1, D4.3A). Contrato en
// Backend/documents/documentacionApi.yaml; reglas en docs/architecture/identidad-y-acceso.md.
//
// - Usa solo http() (D4.2): mismo origen, cookie de sesión y cabecera CSRF. Un 401 lo resuelve http()
//   cerrando la sesión local; acá se propaga sin otro tratamiento. Un 403 no cierra la sesión.
// - Cada respuesta se lee entera dentro de withCurrentSession: si la sesión cambia mientras llega el cuerpo
//   (por ejemplo, el de una emisión, que trae la credencial), se descarta con AbortError.
// - Los errores llevan `status` y el mensaje del backend, que ya está en español y explica la regla
//   (último administrador, inmobiliaria de baja, email registrado). Un 5xx no muestra detalles internos.
// - Quién puede hacer qué lo decide el backend en cada operación; la UI solo evita ofrecer lo que no va a pasar.

import { http, withCurrentSession } from "../http/http";
import { esCredencialDeEnlace } from "../../utils/usuarios";

const BASE = "/usuarios";

const SIN_CONEXION = "No se pudo conectar con el servidor. Revisá tu conexión e intentá de nuevo.";
const SIN_SERVICIO = "El servidor no pudo completar la operación. Intentá de nuevo en unos minutos.";
const ALTA_INCIERTA = "No se pudo confirmar si la cuenta se creó. Revisá el listado antes de volver a intentarlo.";

const POR_ESTADO = {
  400: "Revisá los datos ingresados.",
  403: "No tenés permisos para esta operación.",
  404: "La cuenta ya no existe.",
  409: "La operación no se pudo hacer porque la cuenta cambió. Actualizá el listado.",
  429: "Hubo demasiados pedidos. Esperá un momento e intentá de nuevo.",
};

/**
 * Error de una operación de Usuarios.
 * - status: el HTTP, o 0 si no hubo respuesta (`sinRespuesta`: no se sabe si el servidor la ejecutó).
 * - campos: errores de validación por campo del contrato (rol, email, username, inmobiliariaId).
 */
function errorDeUsuarios(status, message, extra = {}) {
  return Object.assign(new Error(message), { status, ...extra });
}

function errorDeRespuesta(res, json) {
  if (res.status >= 500) return errorDeUsuarios(res.status, SIN_SERVICIO);
  const campos = {};
  for (const { field, message } of Array.isArray(json?.errors) ? json.errors : []) {
    if (field) campos[field.split(".")[0]] = message;
  }
  const detalle = Object.values(campos).join(". ");
  const message = (res.status === 400 && detalle) || json?.message || POR_ESTADO[res.status] || SIN_SERVICIO;
  return errorDeUsuarios(res.status, message, { code: json?.code, campos });
}

/** Solicitud completa (status y cuerpo) de la sesión con la que salió. Devuelve `data` del cuerpo. */
function pedir(path, opts = {}) {
  return withCurrentSession(async () => {
    let res;
    try {
      res = await http(path, opts);
    } catch (error) {
      // 401 (sesión cerrada por http) y AbortError (cancelada o de otra sesión) los resuelve quien llamó.
      if (error?.status === 401 || error?.name === "AbortError") throw error;
      throw errorDeUsuarios(0, SIN_CONEXION, { sinRespuesta: true, cause: error });
    }
    const json = await res.json().catch(() => null);
    if (!res.ok) throw errorDeRespuesta(res, json);
    if (json?.data === undefined) throw errorDeUsuarios(res.status, SIN_SERVICIO);
    return json.data;
  });
}

/** Solo los campos del contrato: un campo de más (password, estado) el backend lo rechaza o no le corresponde. */
function cuerpo({ username, email, rol, inmobiliariaId } = {}) {
  const body = {};
  if (username !== undefined) body.username = username;
  if (email !== undefined) body.email = email;
  if (rol !== undefined) body.rol = rol;
  if (inmobiliariaId !== undefined) body.inmobiliariaId = inmobiliariaId;
  return body;
}

// El backend responde distinto según la operación: data.usuario (alta), data.user (edición y estado).
const cuentaDe = (data, clave) => {
  const cuenta = data?.[clave];
  if (!cuenta?.id) throw errorDeUsuarios(200, SIN_SERVICIO);
  return cuenta;
};

/** Todas las cuentas (el backend no pagina). Cada una trae su inmobiliaria con estadoOperativo. */
export async function listarUsuarios({ signal } = {}) {
  const data = await pedir(BASE, { signal });
  if (!Array.isArray(data)) throw errorDeUsuarios(200, SIN_SERVICIO);
  return data;
}

/** Alta: nace PENDIENTE_ACTIVACION y sin contraseña. Devuelve la cuenta creada. */
export async function crearUsuario(datos) {
  try {
    return cuentaDe(await pedir(BASE, { method: "POST", body: cuerpo(datos) }), "usuario");
  } catch (e) {
    // Un 2xx sin la cuenta no confirma el alta ni el fracaso: el backend pudo haberla creado.
    if (e?.status >= 200 && e?.status < 300) {
      throw errorDeUsuarios(e.status, ALTA_INCIERTA, { resultadoIncierto: true });
    }
    throw e;
  }
}

/** Edición parcial: solo viajan los campos presentes. Devuelve la cuenta como quedó. */
export async function actualizarUsuario(id, datos) {
  return cuentaDe(await pedir(`${BASE}/${id}`, { method: "PUT", body: cuerpo(datos) }), "user");
}

export async function desactivarUsuario(id) {
  return cuentaDe(await pedir(`${BASE}/${id}/desactivar`, { method: "PATCH" }), "user");
}

/** El estado resultante lo decide el backend: ACTIVO o, si nunca se activó, PENDIENTE_ACTIVACION. */
export async function reactivarUsuario(id) {
  return cuentaDe(await pedir(`${BASE}/${id}/reactivar`, { method: "PATCH" }), "user");
}

/**
 * Emite un enlace de ACTIVACION o RECUPERACION; invalida el anterior del mismo tipo. Devuelve
 * { token, tipo, expiresAt } una sola vez: quien lo recibe lo conserva solo en memoria y no lo registra.
 */
export async function emitirEnlace(id, tipo) {
  const ruta = tipo === "ACTIVACION" ? "activacion" : tipo === "RECUPERACION" ? "recuperacion" : null;
  if (!ruta) throw new Error(`Tipo de enlace inválido: ${tipo}`);
  const data = await pedir(`${BASE}/${id}/enlaces/${ruta}`, { method: "POST" });
  // Una respuesta sin esta forma no se usa para armar un enlace.
  if (!esCredencialDeEnlace(data?.token) || data.tipo !== tipo || Number.isNaN(Date.parse(data.expiresAt))) {
    throw errorDeUsuarios(201, SIN_SERVICIO);
  }
  return { token: data.token, tipo: data.tipo, expiresAt: data.expiresAt };
}

/** Revoca los enlaces vigentes. Devuelve cuántos había (0 no es un error). */
export async function revocarEnlaces(id) {
  const data = await pedir(`${BASE}/${id}/enlaces/revocar`, { method: "PATCH" });
  const revocados = Number(data?.revocados);
  if (!Number.isInteger(revocados) || revocados < 0) throw errorDeUsuarios(200, SIN_SERVICIO);
  return revocados;
}
