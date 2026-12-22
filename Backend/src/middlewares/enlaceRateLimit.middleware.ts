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
//  · General: 600 rechazos por minuto para todo el proceso, con un contador único. Solo cuenta los enlaces
//    rechazados que consultaron la base (con forma de credencial): una contraseña que no cumple la política
//    o un token con otra forma no la consultan, así que no gastan el cupo de todos.
//
// No protegen la credencial, que tiene 256 bits y no se adivina: acotan las consultas que puede provocar
// quien manda enlaces inventados. Cada una es una búsqueda por índice único, barata: el tope general es alto
// para que agotarlo exija un ataque sostenido, no unos pocos pedidos por segundo. Argon2id no corre para esos
// enlaces y tiene su propio tope de capacidad.
//
// Solo cuentan los 400. Memoria acotada: un contador general y uno por origen con ventana abierta.
//
// Limitaciones: viven en memoria, por proceso, como los del login. Y un ataque sostenido que agote el
// general demora a quien esté activando o recuperando su cuenta mientras dure: hasta que el límite por
// origen actúe en Cloud Run (#407), un contador compartido no distingue al atacante.
// ─────────────────────────────────────────────────────────────────────────────

const MINUTO = 60 * 1000;
export const ENLACE_RECHAZOS_POR_ORIGEN = 50;
export const ENLACE_RECHAZOS_GENERAL = 600;
export const ENLACE_DEMASIADAS_SOLICITUDES =
    'Demasiadas solicitudes. Esperá unos minutos y volvé a intentar. Si mientras tanto el enlace venció, pedí uno nuevo a la administración.';

/** La pone el controller antes de usar un token con forma de credencial: el rechazo consultó la base. */
export function marcarEnlaceConsultado(res: Response): void {
    res.locals.enlaceConsultado = true;
}
const consultoLaBase = (res: Response) => res.locals.enlaceConsultado === true;

/**
 * 429 de las rutas de enlaces. El motivo queda solo en el log, sin IP ni credencial. El límite no gasta el
 * enlace, pero puede vencer mientras se espera: el mensaje no promete que siga sirviendo.
 */
export function sendEnlaceRateLimited(req: Request, res: Response, motivo: 'origen' | 'general' | 'capacidad', retryAfterSeconds?: number): void {
    writeLog({ severity: 'WARNING', message: `[RATE_LIMIT] 429 POST ${req.baseUrl}${req.route.path}`, motivo, ...requestLogFields(res) });
    if (retryAfterSeconds !== undefined) res.setHeader('Retry-After', String(retryAfterSeconds));
    res.status(429).json({
        success: false,
        code: 'TOO_MANY_REQUESTS',
        message: ENLACE_DEMASIADAS_SOLICITUDES,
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
    requestWasSuccessful: (_req, res) => !(res.statusCode === 400 && consultoLaBase(res)),
    keyGenerator: () => CLAVE_GENERAL,
    handler: (req, res) => sendEnlaceRateLimited(req, res, 'general'),
});

export const enlaceRateLimiter = [porOrigen, general];
