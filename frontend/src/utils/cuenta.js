// Presentación de la cuenta propia (Mi cuenta, D4.3C). Las sesiones llegan de GET /cuenta/sesiones:
// { id, createdAt, lastActivityAt, expiresAt, venceAt, dispositivo, actual }. `dispositivo` es una etiqueta
// del backend ("Chrome · Windows", "Safari · iOS", solo el navegador o solo el sistema) o null.
import { fmtFechaHora } from "./usuarios";

const DISPOSITIVO_DESCONOCIDO = "Dispositivo desconocido";

export const etiquetaDispositivo = (dispositivo) => dispositivo || DISPOSITIVO_DESCONOCIDO;

// Sistemas de la lista del backend (Backend/src/utils/dispositivo.ts). Solo se distingue lo que el sistema
// dice con certeza: Android o iOS pueden ser un teléfono o una tableta, y un navegador solo no dice nada.
const COMPUTADORAS = new Set(["Windows", "macOS", "Linux", "ChromeOS"]);
const MOVILES = new Set(["Android", "iOS"]);

/** "computadora", "movil" (teléfono o tableta) o "desconocido", para elegir el ícono. */
export function tipoDeDispositivo(dispositivo) {
  const sistema = String(dispositivo ?? "").split(" · ").pop();
  if (COMPUTADORAS.has(sistema)) return "computadora";
  if (MOVILES.has(sistema)) return "movil";
  return "desconocido";
}

/** La sesión actual primero; las demás, en el orden del backend (la actividad más reciente primero). */
export function ordenarSesiones(sesiones) {
  return [...sesiones.filter((s) => s.actual), ...sesiones.filter((s) => !s.actual)];
}

const mismoDia = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const hora = (d) => d.toLocaleTimeString("es-AR", { hour: "2-digit", minute: "2-digit" });

// es-AR escribe "p. m." con espacios comunes: sin esto, el renglón puede cortarse entre "p." y "m.".
const sinCortes = (texto) => texto.replace(/\s([ap])\.\s?m\./g, "\u00a0$1.\u00a0m.");

/** Momento breve para una sesión: "hoy a las 14:32", o la fecha y hora completas si fue otro día. */
export function momento(valor, ahora = new Date()) {
  const d = new Date(valor);
  if (Number.isNaN(d.getTime())) return "—";
  return sinCortes(mismoDia(d, ahora) ? `hoy a las ${hora(d)}` : fmtFechaHora(d));
}

/** Segundos de espera en "m:ss", para un límite de intentos. */
export function esperaLegible(segundos) {
  const s = Math.max(0, Math.ceil(segundos));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
