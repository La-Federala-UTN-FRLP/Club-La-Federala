import type { NextFunction, Request, Response } from 'express';
import { resolveCorsOrigin } from '../config/cors.origins';

// Protección CSRF (D4.2A). La credencial viaja sola en una cookie, así que cada request que modifica
// estado debe probar que salió del frontend, incluidos login y logout. Exige las dos cosas:
//
// 1. `Origin` presente y autorizado. El navegador lo envía en todo POST, PUT, PATCH y DELETE, y el código
//    de una página no puede falsificarlo.
// 2. La cabecera propia. Un formulario HTML no puede enviarla, y desde otro origen obliga a un preflight
//    que CORS solo aprueba para el frontend.
//
// No usa una segunda cookie con un token: Firebase Hosting reenvía únicamente `__session`. SameSite=Lax
// es una defensa adicional, no la principal. Los clientes que no son navegadores envían ambas cabeceras.
export const CSRF_HEADER = 'X-CSRF-Protection';
export const CSRF_HEADER_VALUE = '1';

// GET, HEAD y OPTIONS no modifican estado en esta API.
const METODOS_SEGUROS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function csrfProtection(req: Request, res: Response, next: NextFunction) {
    if (METODOS_SEGUROS.has(req.method)) return next();

    const origin = req.headers.origin;
    const autorizado = !!origin && resolveCorsOrigin(origin, process.env.FRONTEND_URL, process.env.NODE_ENV);
    if (autorizado && req.get(CSRF_HEADER) === CSRF_HEADER_VALUE) return next();

    return res.status(403).json({
        success: false,
        code: 'CSRF_REJECTED',
        message: 'La solicitud no proviene de un origen autorizado.',
    });
}
