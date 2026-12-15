// Estado local de la sesión. No guarda credenciales: la sesión vive en una cookie HttpOnly que
// JavaScript no puede leer, y la única autoridad sobre su vigencia es el backend.
//
// Cada cambio de identidad crea un objeto nuevo. Una solicitud recuerda el objeto con el que salió y lo
// compara por identidad al volver: si cambió, la respuesta es de una sesión anterior y se descarta.

let current = { active: false };
let onExpired = null;
let lastActivity = 0;

export const getSession = () => current;

export function startSession() {
  current = { active: true };
}

export function endSession() {
  current = { active: false };
}

/** El backend respondió 401. Solo cierra la sesión con la que salió la solicitud, y una única vez. */
export function expireSession(session) {
  if (session !== current || !session.active) return;
  endSession();
  onExpired?.();
}

/** Único suscriptor: AuthProvider. */
export function onSessionExpired(callback) {
  onExpired = callback;
  return () => {
    if (onExpired === callback) onExpired = null;
  };
}

// Última solicitud que el backend contó como actividad (ver activity.js).
export const noteActivity = () => { lastActivity = Date.now(); };
export const lastActivityAt = () => lastActivity;
