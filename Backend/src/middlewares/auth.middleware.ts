import { Request, Response, NextFunction } from 'express';
import { validarSesion } from '../services/sesion.service';
import { readSessionCookie } from '../utils/sessionCookie';
import { errorCodeForStatus } from './error.middleware';

// Rechazo de auth con el contrato de error (D4): { success, code, message }.
// `error` repite el mensaje por compatibilidad: el frontend todavía lo lee (deprecated).
export function sendAuthError(res: Response, status: 401 | 403, message: string) {
  return res.status(status).json({ success: false, code: errorCodeForStatus(status), message, error: message });
}

// El mismo mensaje para credencial ausente, inválida, vencida, revocada o de una cuenta no operativa:
// el motivo no se revela.
export const SESION_INVALIDA = 'No hay una sesión válida. Iniciá sesión nuevamente.';

// Extender tipo Request
declare global {
  namespace Express {
      interface Request {
          user?: {
              id: number;
              email: string;
              role: 'ADMINISTRADOR' | 'INMOBILIARIA' | 'TECNICO' | 'GESTOR';
              inmobiliariaId?: number | null;
          }
      }
  }
}

/**
 * Los requests que el frontend dispara solo (polling, refrescos en segundo plano) llevan esta cabecera
 * con el valor `passive`: se autentican, pero no cuentan como actividad. Así una pestaña abierta no
 * mantiene viva la sesión de alguien que se fue.
 */
export const SESSION_ACTIVITY_HEADER = 'X-Session-Activity';

// Autenticación: la cookie identifica la sesión; la cuenta, su rol y su inmobiliaria salen de la base en
// cada request. Ningún otro dato enviado por el cliente participa (tampoco Authorization).
function crearAuthenticate({ renuevaActividad }: { renuevaActividad: boolean }) {
  return async function authenticate(req: Request, res: Response, next: NextFunction) {
    let identity;
    try {
      const credencial = readSessionCookie(req);
      const renovarActividad = renuevaActividad && req.get(SESSION_ACTIVITY_HEADER) !== 'passive';
      identity = credencial && await validarSesion(credencial, { renovarActividad });
    } catch (error) {
      // Un error de la base no es un problema de credenciales: va al handler (500).
      return next(error);
    }
    if (!identity) return sendAuthError(res, 401, SESION_INVALIDA);

    req.user = {
      id: identity.id,
      email: identity.email,
      role: identity.role,
      ...(identity.inmobiliariaId != null && { inmobiliariaId: identity.inmobiliariaId })
    };
    next();
  };
}

export const authenticate = crearAuthenticate({ renuevaActividad: true });

/** Para comprobar la identidad (GET /auth/me) sin que la comprobación cuente como actividad. */
export const authenticateSinActividad = crearAuthenticate({ renuevaActividad: false });

// Autorización: Middleware para verificar roles
// allowedRoles: los roles admitidos quedan legibles en el middleware (solo lectura) para que el test
// de la OpenAPI compare x-roles con la autorización real de cada ruta.
export function authorize(...roles: string[]) {
  const middleware = (req: Request, res: Response, next: NextFunction) => {
      if (!req.user) {
          return sendAuthError(res, 401, 'No autenticado');
      }
      if (!roles.includes(req.user.role)) {
          return sendAuthError(res, 403, 'No tienes permisos para esta acción');
      }
      next();
  };
  return Object.assign(middleware, { allowedRoles: Object.freeze([...roles]) as readonly string[] });
}
