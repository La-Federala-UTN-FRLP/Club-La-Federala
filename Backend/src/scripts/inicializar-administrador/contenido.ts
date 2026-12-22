// Contenido del sobre de la inicialización: lo mínimo para armar el enlace de activación y saber de qué
// cuenta es. Se sella con sobreCifrado (RSA-OAEP-SHA256 + AES-256-GCM) y solo se abre localmente.
//
// El sobre no trae el destino del enlace: quien lo abre indica el origen del frontend (--origen) y el enlace
// se arma acá, con el formato de siempre (/activar#token=…). Un sobre manipulado no puede llevar a otro sitio.
import { esCredencial } from '../../utils/credencial';
import { abrirSobre, sellarSobre, SobreError } from '../sobre/sobreCifrado';

export const TIPO_CONTENIDO = 'ACTIVACION_ADMINISTRADOR';
const VERSION_CONTENIDO = 1;
const EMAIL = /^[^\s@]+@[^\s@]+$/;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

export type ContenidoActivacion = {
    tipo: typeof TIPO_CONTENIDO;
    version: typeof VERSION_CONTENIDO;
    cuentaId: number;
    email: string;
    token: string;
    expiresAt: string;
};

export function sellarActivacion(clavePublica: string, datos: { cuentaId: number; email: string; token: string; expiresAt: Date }): string {
    const contenido: ContenidoActivacion = {
        tipo: TIPO_CONTENIDO,
        version: VERSION_CONTENIDO,
        cuentaId: datos.cuentaId,
        email: datos.email,
        token: datos.token,
        expiresAt: datos.expiresAt.toISOString(),
    };
    return sellarSobre(clavePublica, contenido);
}

/** Valida la forma del contenido descifrado. El mensaje de error no repite ningún valor. */
export function validarContenido(valor: unknown): ContenidoActivacion {
    const c = valor as Partial<ContenidoActivacion> | null;
    const valido = c !== null && typeof c === 'object'
        && c.tipo === TIPO_CONTENIDO
        && c.version === VERSION_CONTENIDO
        && Number.isInteger(c.cuentaId) && (c.cuentaId as number) > 0
        && typeof c.email === 'string' && EMAIL.test(c.email)
        && typeof c.token === 'string' && esCredencial(c.token)
        && typeof c.expiresAt === 'string' && !Number.isNaN(Date.parse(c.expiresAt));
    if (!valido) throw new SobreError('El sobre no contiene un enlace de activación de administrador válido');
    return c as ContenidoActivacion;
}

/**
 * Origen del frontend donde se activa la cuenta: https con solo esquema y host (y puerto). http solo en
 * localhost, para el ensayo local.
 */
export function validarOrigen(raw: string | undefined): string {
    let url: URL;
    try {
        url = new URL(raw ?? '');
    } catch {
        throw new SobreError('Falta --origen=<https://dominio del frontend> o no es una URL');
    }
    const soloOrigen = (url.pathname === '/' || url.pathname === '') && !url.search && !url.hash && !url.username && !url.password;
    const esquemaValido = url.protocol === 'https:' || (url.protocol === 'http:' && LOOPBACK.has(url.hostname));
    if (!soloOrigen || !esquemaValido) {
        throw new SobreError('--origen debe ser solo el origen del frontend (https://dominio, sin ruta ni parámetros; http solo en localhost)');
    }
    return url.origin;
}

export type EnlaceRecuperado = { enlace: string; email: string; cuentaId: number; expiresAt: string; vencido: boolean };

/** Abre el sobre, valida su contenido y arma el enlace sobre el origen indicado por quien lo abre. */
export function abrirActivacion(privateKeyPem: string, sobreB64: string, origen: string, ahora = new Date()): EnlaceRecuperado {
    const base = validarOrigen(origen);
    let valor: unknown;
    try {
        valor = abrirSobre(privateKeyPem, sobreB64);
    } catch {
        // Clave equivocada, sobre alterado o truncado: GCM y OAEP no dicen cuál, y no hace falta.
        throw new SobreError('No se pudo abrir el sobre: la clave privada no corresponde o el sobre está alterado o incompleto');
    }
    const contenido = validarContenido(valor);
    const enlace = new URL('/activar', base);
    enlace.hash = `token=${contenido.token}`;
    return {
        enlace: enlace.toString(),
        email: contenido.email,
        cuentaId: contenido.cuentaId,
        expiresAt: contenido.expiresAt,
        vencido: Date.parse(contenido.expiresAt) <= ahora.getTime(),
    };
}
