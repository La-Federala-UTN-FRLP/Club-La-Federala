// Señal de actividad para el trabajo largo sin solicitudes, como completar un formulario extenso.
//
// El backend cierra la sesión tras 30 minutos sin solicitudes. Cuando el usuario interactúa y pasaron más
// de 5 minutos desde la última que contó, se envía una sola. Sin interacción no se envía nada: una
// pestaña abierta no mantiene viva la sesión. Solo importa que hubo un evento, nunca cuál.

import { http } from "../http/http";
import { lastActivityAt } from "./session";

export const ACTIVITY_SIGNAL_MS = 5 * 60 * 1000;

// Lectura mínima habilitada para los cuatro roles. HEAD: no trae datos.
const SIGNAL_PATH = "/personas?limit=1";

export function watchActivity() {
  let lastAttempt = 0;

  function handleInteraction() {
    const now = Date.now();
    if (now - Math.max(lastActivityAt(), lastAttempt) < ACTIVITY_SIGNAL_MS) return;
    lastAttempt = now;
    // Si la sesión ya venció, el 401 la cierra por el camino habitual. Cualquier otro error se ignora.
    http(SIGNAL_PATH, { method: "HEAD" }).catch(() => {});
  }

  window.addEventListener("pointerdown", handleInteraction);
  window.addEventListener("keydown", handleInteraction);
  return () => {
    window.removeEventListener("pointerdown", handleInteraction);
    window.removeEventListener("keydown", handleInteraction);
  };
}
