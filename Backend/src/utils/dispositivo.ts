// Etiqueta orientativa del dispositivo de una sesión (D4.3C), para que su titular la reconozca en la lista de
// sesiones: "Chrome · Windows". Se guarda solo la etiqueta, que sale de una lista cerrada: nunca el
// User-Agent, que puede identificar a la persona, ni versiones, modelos, IP o ubicación.
//
// El User-Agent lo declara el cliente y se puede falsear: la etiqueta no sirve para decidir nada de
// seguridad. Además, Chromium reduce el suyo a la familia del navegador y del sistema, que es lo único que
// se busca acá.

// Más que suficiente para los marcadores buscados; acota el trabajo con un encabezado enorme.
const LARGO_MAXIMO_ANALIZADO = 512;

// El orden importa: Edge, Opera y Samsung Internet también dicen "Chrome", y casi todos dicen "Safari".
const NAVEGADORES: ReadonlyArray<readonly [string, RegExp]> = [
    ['Edge', /\bEdg(?:e|A|iOS)?\//],
    ['Opera', /\b(?:OPR|OPT|Opera)\//],
    ['Samsung Internet', /\bSamsungBrowser\//],
    ['Firefox', /\b(?:Firefox|FxiOS)\//],
    ['Chrome', /\b(?:Chrome|CriOS)\//],
    ['Safari', /\bVersion\/[\d.]+.*\bSafari\//],
];

// Android y ChromeOS también dicen "Linux"; iPadOS puede presentarse como macOS.
const SISTEMAS: ReadonlyArray<readonly [string, RegExp]> = [
    ['Android', /\bAndroid\b/],
    ['iOS', /\b(?:iPhone|iPad|iPod)\b/],
    ['ChromeOS', /\bCrOS\b/],
    ['Windows', /\bWindows\b/],
    ['macOS', /\bMac OS X\b|\bMacintosh\b/],
    ['Linux', /\bLinux\b/],
];

const primero = (ua: string, opciones: ReadonlyArray<readonly [string, RegExp]>) =>
    opciones.find(([, patron]) => patron.test(ua))?.[0];

/** "Navegador · Sistema", uno solo de los dos, o null si no se reconoce ninguno. */
export function etiquetaDispositivo(userAgent: string | undefined): string | null {
    if (!userAgent) return null;
    const ua = userAgent.slice(0, LARGO_MAXIMO_ANALIZADO);
    const partes = [primero(ua, NAVEGADORES), primero(ua, SISTEMAS)].filter(Boolean);
    return partes.length > 0 ? partes.join(' · ') : null;
}
