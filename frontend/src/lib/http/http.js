// src/lib/http/http.js
// Único transporte hacia nuestra API, siempre por rutas relativas del mismo origen (`/api`).
// - La sesión viaja en una cookie HttpOnly que agrega el navegador: acá no hay credenciales.
// - Toda solicitud que modifica estado lleva la cabecera CSRF. El navegador agrega `Origin`.
// - Un 401 cierra la sesión local, y solo si es la misma con la que salió la solicitud. Un 403 no la cierra.
// - Solo el status decide: el texto del body nunca se interpreta como "sesión expirada"
//   (un mensaje de dominio como "…EXPIRADA…" o "Se expiraron…" no cierra la sesión).

import { expireSession, getSession, noteActivity } from "../auth/session";

const API_BASE = "/api";
const SAFE_METHODS = new Set(["GET", "HEAD"]);

function assertCurrentSession(session) {
  if (session !== getSession()) throw new DOMException("La sesión cambió durante la solicitud", "AbortError");
}

/**
 * Conserva la identidad efectiva hasta que termine la lectura, incluido el cuerpo si se consume
 * dentro de request. Un cambio de sesión invalida los datos incluso al reingresar con la misma cuenta.
 */
export async function withCurrentSession(request) {
  const session = getSession();
  try {
    return await request();
  } finally {
    assertCurrentSession(session);
  }
}

/**
 * fetch a nuestra API sin interpretar el status. Para el resto de la app está `http()`; esto lo usan
 * directamente login, logout y la comprobación de identidad, donde un 401 no es "se venció la sesión".
 *
 * Si la sesión cambió mientras la solicitud estaba en curso, rechaza con AbortError.
 *
 * @param {string} path - Ruta dentro de la API ("/lotes"). Una URL absoluta se rechaza.
 * @param {object} [opts] - Opciones de fetch; `body` es un objeto JSON o un FormData.
 * @param {boolean} [opts.passive] - Solicitud que no inició el usuario (polling, refrescos en segundo
 *   plano): el backend la autentica sin contarla como actividad.
 */
export async function apiFetch(path, { method = "GET", headers, body, passive = false, ...rest } = {}) {
  // Las cabeceras propias y la cookie no salen de nuestra API (por ejemplo, hacia una URL firmada).
  if (!/^\/(?!\/)/.test(path)) throw new Error(`Ruta de API inválida: ${path}`);

  const session = getSession();
  // El navegador debe agregar el boundary de multipart; el JSON conserva su contrato.
  const isMultipart = body instanceof FormData;
  const res = await fetch(`${API_BASE}${path}`, {
    ...rest,
    method,
    credentials: "same-origin",
    headers: {
      ...(!isMultipart ? { "Content-Type": "application/json" } : {}),
      ...headers,
      ...(!SAFE_METHODS.has(method.toUpperCase()) ? { "X-CSRF-Protection": "1" } : {}),
      ...(passive ? { "X-Session-Activity": "passive" } : {}),
    },
    body: body != null ? (isMultipart ? body : JSON.stringify(body)) : undefined,
  });

  assertCurrentSession(session);
  if (res.ok && !passive) noteActivity();
  return res;
}

// ---------------------------------------------------------------------
// http() → devuelve el Response. Un 401 cierra la sesión local; AuthProvider lleva al login.
// ---------------------------------------------------------------------
export async function http(path, opts = {}) {
  const session = getSession();
  const res = await apiFetch(path, opts);

  if (res.status === 401) {
    if (!opts.signal?.aborted) expireSession(session);
    const err = new Error("Sesión expirada o inválida. Iniciá sesión de nuevo.");
    err.status = 401;
    throw err;
  }

  return res;
}

// ---------------------------------------------------------------------
// httpJson() → te da el JSON (objeto). No asume shape concreto.
// ---------------------------------------------------------------------
export async function httpJson(path, opts = {}) {
  const res = await http(path, opts);
  // si el back devolvió 204 o no-json, devolvemos objeto vacío
  const text = await res.text();
  try { return text ? JSON.parse(text) : {}; }
  catch { return {}; }
}

// ---------------------------------------------------------------------
// Helpers genéricos (reutilizables por cualquier módulo de API)
// ---------------------------------------------------------------------

// Devuelve SIEMPRE un array, normalizando respuestas tipo {data: []} o [].
export function normalizeApiListResponse(json) {
  if (Array.isArray(json)) return json;
  if (json?.data && Array.isArray(json.data)) return json.data;
  if (json?.items && Array.isArray(json.items)) return json.items;
  return [];
}

// Obtiene "listas" de cualquier endpoint con httpJson() y normaliza a array
export async function getList(path, opts) {
  const json = await httpJson(path, opts);
  return normalizeApiListResponse(json);
}
