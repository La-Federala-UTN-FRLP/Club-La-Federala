import type { Request, Response } from 'express';
import { rateLimit, type Options } from 'express-rate-limit';
import { requestLogFields, writeLog } from '../utils/structuredLog';
import { hasTrustedLoginOrigin, loginClientKey } from './loginRateLimit.middleware';

// ─────────────────────────────────────────────────────────────────────────────
// Límites de POST /api/auth/activar y /api/auth/recuperar (D4.3A). Las dos rutas comparten contadores y no
// tocan los del login: agotarlos no impide entrar a nadie.
//
//  · Por origen: 50 rechazos cada 15 minutos, solo si el origen es confiable (mismo criterio que el login;
//    hoy no actúa en Cloud Run).
//  · General: 60 rechazos por minuto para todo el proceso, con un contador único.
//
// No protegen la credencial, que tiene 256 bits y no se adivina: acotan las consultas que puede provocar
// quien manda enlaces inventados. Argon2id no corre para esos enlaces y tiene su propio tope de capacidad.
//
// Solo cuentan los 400 (enlace o contraseña rechazados). Memoria acotada: un contador general y uno por
// origen con ventana abierta.
//
// Limitaciones: viven en memoria, por proceso, como los del login. Y quien agote el general demora hasta un
// minuto a quien esté activando o recuperando su cuenta en ese momento; el enlace no se pierde.
// ─────────────────────────────────────────────────────────────────────────────

const MINUTO = 60 * 1000;
export const ENLACE_RECHAZOS_POR_ORIGEN = 50;
export const ENLACE_RECHAZOS_GENERAL = 60;

/** 429 de las rutas de enlaces. El motivo queda solo en el log, sin IP ni credencial. */
export function sendEnlaceRateLimited(req: Request, res: Response, motivo: 'origen' | 'general' | 'capacidad', retryAfterSeconds?: number): void {
    writeLog({ severity: 'WARNING', message: `[RATE_LIMIT] 429 POST ${req.baseUrl}${req.route.path}`, motivo, ...requestLogFields(res) });
    if (retryAfterSeconds !== undefined) res.setHeader('Retry-After', String(retryAfterSeconds));
    res.status(429).json({
        success: false,
        code: 'TOO_MANY_REQUESTS',
        message: 'Demasiadas solicitudes. Esperá unos minutos y volvé a intentar con el mismo enlace.',
    });
}

const comunes = {
    skipSuccessfulRequests: true,
    requestWasSuccessful: (_req, res) => res.statusCode !== 400,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
} satisfies Partial<Options>;

const porOrigen = rateLimit({
    ...comunes,
    windowMs: 15 * MINUTO,
    limit: ENLACE_RECHAZOS_POR_ORIGEN,
    skip: (req) => !hasTrustedLoginOrigin(req),
    keyGenerator: (req) => loginClientKey(req),
    handler: (req, res) => sendEnlaceRateLimited(req, res, 'origen'),
});

const CLAVE_GENERAL = 'general';
const general = rateLimit({
    ...comunes,
    windowMs: MINUTO,
    limit: ENLACE_RECHAZOS_GENERAL,
    keyGenerator: () => CLAVE_GENERAL,
    handler: (req, res) => sendEnlaceRateLimited(req, res, 'general'),
});

export const enlaceRateLimiter = [porOrigen, general];
