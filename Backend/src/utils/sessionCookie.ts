import type { CookieOptions, Request, Response } from 'express';
import { getWebEnv } from '../config/env';
import { SESION_DURACION_MS } from '../services/sesion.service';

// Firebase Hosting solo reenvía al backend la cookie con este nombre.
export const SESSION_COOKIE = '__session';

// Sin Domain: la cookie queda limitada al host que la emitió. Al limpiarla, el navegador exige el mismo
// path y los mismos atributos, por eso salen del mismo lugar.
const atributos = (): CookieOptions => ({
    httpOnly: true,
    secure: getWebEnv().sessionCookieSecure,
    sameSite: 'lax',
    path: '/api',
});

/** El vencimiento de la cookie solo acompaña al de la sesión: quien decide es PostgreSQL. */
export function setSessionCookie(res: Response, credencial: string): void {
    res.cookie(SESSION_COOKIE, credencial, { ...atributos(), maxAge: SESION_DURACION_MS });
}

export function clearSessionCookie(res: Response): void {
    res.clearCookie(SESSION_COOKIE, atributos());
}

/**
 * Credencial de la cookie de sesión. Si la cookie llega repetida devuelve null: no hay forma de saber
 * cuál emitió el backend y cuál agregó otro (otro path o un subdominio).
 */
export function readSessionCookie(req: Request): string | null {
    const prefijo = `${SESSION_COOKIE}=`;
    const valores = (req.headers.cookie ?? '').split(';').map((c) => c.trim()).filter((c) => c.startsWith(prefijo));
    return valores.length === 1 ? valores[0].slice(prefijo.length) || null : null;
}
