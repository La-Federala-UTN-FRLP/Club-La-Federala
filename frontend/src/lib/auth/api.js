// Adapter de autenticación: los endpoints de sesión, el uso de enlaces de acceso y sus mensajes.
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

// Mismo texto que el backend para cualquier enlace que no sirve: no distingue si no existe, venció, se usó
// o se revocó, ni dice de qué cuenta es.
export const ENLACE_INVALIDO = "El enlace no es válido o ya no está disponible. Pedí uno nuevo a la administración.";

// Un 2xx que no se puede interpretar no afirma éxito ni fracaso: el backend pudo haber usado el enlace.
export const ENLACE_RESULTADO_INCIERTO = "No se pudo confirmar el resultado. El enlace pudo haberse usado: si no podés iniciar sesión, pedí uno nuevo a la administración.";

async function usarEnlaceError(res) {
  const json = await res.json().catch(() => null);
  switch (res.status) {
    case 400: {
      if (json?.code === "ENLACE_INVALIDO") return Object.assign(fail(400, ENLACE_INVALIDO), { terminal: true });
      // VALIDATION_ERROR: la contraseña no cumple la política. El enlace no se gastó.
      const detalle = (Array.isArray(json?.errors) ? json.errors : [])
        .filter(({ field }) => field === "password").map(({ message }) => message).join(". ");
      return fail(400, detalle || "Revisá la contraseña nueva.");
    }
    case 403:
      return fail(403, "El servidor rechazó el pedido por seguridad. Recargá la página desde el enlace original e intentá de nuevo.");
    case 429:
      // El límite no gasta el enlace, pero el enlace puede vencer mientras se espera.
      return Object.assign(
        fail(429, `Hubo demasiados intentos. ${esperaLegible(res)} y volvé a intentar con este mismo enlace. Si mientras tanto venció, pedí uno nuevo a la administración.`),
        { retryAfterSeconds: Number(res.headers.get("Retry-After")) || null },
      );
    default:
      return fail(res.status, SIN_SERVICIO);
  }
}

/**
 * Usa un enlace de ACTIVACION o RECUPERACION para fijar la contraseña. No inicia sesión ni devuelve datos de
 * la cuenta. Ruta pública: va por apiFetch y no por http(), porque un 401 acá no habla de la sesión que
 * pueda haber abierta en el navegador. El token viaja solo en el body del POST.
 *
 * Errores: `terminal` (el enlace no sirve: no reintentar con el mismo), `retryAfterSeconds` en el 429.
 */
export async function apiUsarEnlace(tipo, { token, password, signal } = {}) {
  const ruta = tipo === "ACTIVACION" ? "/auth/activar" : tipo === "RECUPERACION" ? "/auth/recuperar" : null;
  if (!ruta) throw new Error(`Tipo de enlace inválido: ${tipo}`);
  const res = await request(ruta, { method: "POST", body: { token, password }, signal });
  if (!res.ok) throw await usarEnlaceError(res);
  const json = await res.json().catch(() => null);
  // El contrato es 200 con { success: true, message }. Cualquier otro 2xx, HTML o cuerpo incompleto
  // no se muestra como éxito: el enlace pudo haberse consumido igual.
  if (res.status !== 200 || json?.success !== true || typeof json?.message !== "string") {
    throw Object.assign(fail(res.status, ENLACE_RESULTADO_INCIERTO), { resultadoIncierto: true });
  }
}

/** Cierra la sesión en el backend. Si no lo confirma, lanza: la sesión puede seguir abierta. */
export async function apiLogout() {
  const res = await request("/auth/logout", { method: "POST" });
  if (!res.ok) throw fail(res.status, SIN_SERVICIO);
}
