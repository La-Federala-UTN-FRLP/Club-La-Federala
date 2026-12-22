// Etiqueta orientativa del dispositivo de una sesión (D4.3C): solo familias de navegador y sistema, de una
// lista cerrada; nunca datos del User-Agent.
import { etiquetaDispositivo } from '../../../src/utils/dispositivo';

const NAVEGADORES = ['Edge', 'Opera', 'Samsung Internet', 'Firefox', 'Chrome', 'Safari'];
const SISTEMAS = ['Android', 'iOS', 'ChromeOS', 'Windows', 'macOS', 'Linux'];

test.each([
    ['Chrome · Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'],
    ['Edge · Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0'],
    ['Opera · Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/116.0.0.0'],
    ['Firefox · Linux', 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0'],
    ['Firefox · Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0'],
    ['Safari · macOS', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15'],
    ['Chrome · macOS', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'],
    ['Safari · iOS', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1'],
    ['Chrome · iOS', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1'],
    ['Firefox · iOS', 'Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15'],
    ['Edge · iOS', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 EdgiOS/131.2903.68 Mobile/15E148 Safari/605.1.15'],
    // User-Agent reducido de Chromium: modelo "K" y versión 10 fija.
    ['Chrome · Android', 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36'],
    ['Samsung Internet · Android', 'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36'],
    ['Chrome · ChromeOS', 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'],
    // Solo uno de los dos.
    ['Windows', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'],
    ['Firefox', 'Firefox/133.0'],
])('%s', (esperada, ua) => {
    expect(etiquetaDispositivo(ua)).toBe(esperada);
});

test.each([undefined, '', 'curl/8.4.0', 'PostmanRuntime/7.42.0', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'])(
    'no reconocido → null: %p', (ua) => {
        expect(etiquetaDispositivo(ua)).toBeNull();
    },
);

test('solo devuelve familias de la lista cerrada, nunca datos del User-Agent', () => {
    const forma = new RegExp(`^(?:(?:${NAVEGADORES.join('|')})(?: · (?:${SISTEMAS.join('|')}))?|(?:${SISTEMAS.join('|')}))$`);
    const muestras = [
        'Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A.240805.005; wv) AppleWebKit/537.36 Version/4.0 Chrome/131.0.6778.81 Mobile Safari/537.36 usuario@mail.com',
        'Mozilla/5.0 (Windows NT 10.0) Chrome/1.2.3.4 192.168.0.10 Buenos Aires',
        'X'.repeat(300) + ' Firefox/1 Windows',
    ];
    for (const ua of muestras) {
        const etiqueta = etiquetaDispositivo(ua)!;
        expect(etiqueta).toMatch(forma);
        expect(etiqueta.length).toBeLessThanOrEqual(80);
        expect(etiqueta).not.toMatch(/\d|@|Pixel|Buenos/);
    }
});

test('un encabezado enorme se analiza solo al principio', () => {
    expect(etiquetaDispositivo(`${'x'.repeat(100_000)} Chrome/131.0 Windows`)).toBeNull();
    expect(etiquetaDispositivo(`Mozilla/5.0 (Windows NT 10.0) Chrome/131.0 ${'x'.repeat(100_000)}`)).toBe('Chrome · Windows');
});
