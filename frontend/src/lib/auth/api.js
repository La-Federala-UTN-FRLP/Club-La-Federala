// Adapter de autenticación: los tres endpoints de sesión y sus mensajes.
// Usan apiFetch y no http(): acá un 401 no significa que venció una sesión abierta.

import { apiFetch } from "../http/http";

const SIN_CONEXION = "No se pudo conectar con el servidor. Revisá tu conexión e intentá de nuevo.";
const SIN_SERVICIO = "El servicio no pudo completar el pedido. Intentá de nuevo en unos minutos.";

async function request(path, opts) {
  try {
    return await apiFetch(path, opts);
  } catch (error) {
    // Cancelada o de una sesión anterior: lo resuelve quien llamó.
    if (error?.name === "AbortError") throw error;
    throw new Error(SIN_CONEXION, { cause: error });
  }
}

function fail(status, message) {
  return Object.assign(new Error(message), { status });
}

// Un 200 sin usuario (por ejemplo, el index.html de la SPA si falta el rewrite de /api) no es una sesión.
async function readUser(res) {
  const json = await res.json().catch(() => null);
  const user = json?.data?.user;
  if (!user?.id || !user.role) throw fail(res.status, SIN_SERVICIO);
  return user;
}

function esperaLegible(res) {
  const segundos = Number(res.headers.get("Retry-After"));
  if (!(segundos > 0)) return "Esperá unos minutos";
  if (segundos < 60) return `Esperá ${segundos} ${segundos === 1 ? "segundo" : "segundos"}`;
  const minutos = Math.ceil(segundos / 60);
  return `Esperá ${minutos} ${minutos === 1 ? "minuto" : "minutos"}`;
}

async function loginError(res) {
  switch (res.status) {
    case 400: {
      const { errors } = await res.json().catch(() => ({})) ?? {};
      // El mensaje de formato del email viene en inglés desde el backend.
      const detalle = (Array.isArray(errors) ? errors : [])
        .map(({ field, message }) => (field === "email" ? "El email no es válido" : message))
        .filter(Boolean).join(". ");
      return fail(400, detalle || "Revisá el email y la contraseña.");
    }
    // Un único mensaje: no se distingue una cuenta inexistente de una contraseña equivocada.
    case 401:
      return fail(401, "Contraseña o email incorrecto");
    case 403:
      return fail(403, "El servidor rechazó el pedido por seguridad. No es un problema de tu contraseña: recargá la página e intentá de nuevo.");
    case 429:
      return fail(429, `Hubo demasiados intentos. ${esperaLegible(res)} antes de volver a probar.`);
    default:
      return fail(res.status, SIN_SERVICIO);
  }
}

/** Usuario de la sesión vigente, o null si no hay una. No cuenta como actividad. */
export async function apiMe({ signal } = {}) {
  const res = await request("/auth/me", { signal, passive: true });
  if (res.status === 401) return null;
  if (!res.ok) throw fail(res.status, SIN_SERVICIO);
  return readUser(res);
}

/** Inicia sesión. La credencial queda en la cookie; la respuesta trae solo el usuario. */
export async function apiLogin({ email, password }) {
  const res = await request("/auth/login", { method: "POST", body: { email, password } });
  if (!res.ok) throw await loginError(res);
  return readUser(res);
}

/** Cierra la sesión en el backend. Si no lo confirma, lanza: la sesión puede seguir abierta. */
export async function apiLogout() {
  const res = await request("/auth/logout", { method: "POST" });
  if (!res.ok) throw fail(res.status, SIN_SERVICIO);
}
