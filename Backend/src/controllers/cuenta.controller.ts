import { Request, RequestHandler, Response } from 'express';
import * as cuentaService from '../services/cuenta.service';
import { SESION_INVALIDA, sendAuthError } from '../middlewares/auth.middleware';
import { validatedParams } from '../middlewares/validation.middleware';
import { sesionPropiaParamsSchema } from '../validations/cuenta.validation';
import { cambioPasswordLimits } from '../utils/loginLimits';
import { clearSessionCookie, readSessionCookie } from '../utils/sessionCookie';
import { requestLogFields, writeLog } from '../utils/structuredLog';

// La cuenta siempre es la de la sesión: req.user lo completa authenticate desde la cookie.

export const actualizarPerfil: RequestHandler = async (req, res, next) => {
  try {
    const user = await cuentaService.actualizarPerfil(req.user!.id, req.body); // validado por perfilSchema
    if (!user) return void sendAuthError(res, 401, SESION_INVALIDA);
    res.status(200).json({ success: true, data: { user } });
  } catch (err) {
    next(err);
  }
};

/** 429 del cambio de contraseña. El motivo queda solo en el log. */
function sendDemasiadosIntentos(res: Response, motivo: 'cuenta' | 'general' | 'capacidad', retryAfterSeconds: number): void {
  writeLog({ severity: 'WARNING', message: '[RATE_LIMIT] 429 POST /api/cuenta/password', motivo, ...requestLogFields(res) });
  res.setHeader('Retry-After', String(retryAfterSeconds));
  res.status(429).json({ success: false, code: 'TOO_MANY_REQUESTS', message: 'Demasiados intentos. Esperá unos minutos y volvé a intentar.' });
}

// Contraseña actual incorrecta: 400 y no 401. El frontend cierra la sesión ante cualquier 401, y equivocarse
// de contraseña no la invalida.
const PASSWORD_ACTUAL_INCORRECTA = { success: false, code: 'PASSWORD_ACTUAL_INCORRECTA', message: 'La contraseña actual no es correcta.' };
const CONFLICTO = {
  success: false,
  code: 'CONFLICT',
  message: 'La contraseña de la cuenta cambió mientras se procesaba el pedido. Volvé a intentarlo con la contraseña vigente.',
};

export const cambiarPassword: RequestHandler = async (req, res, next) => {
  const userId = req.user!.id;
  const camposLog = { userId, ...requestLogFields(res) };
  // Cada intento reserva su lugar antes de verificar, como el login: varios simultáneos no pasan el tope.
  const reserva = cambioPasswordLimits.reservar(`user:${userId}`);
  if (!reserva.permitido) return sendDemasiadosIntentos(res, reserva.motivo, reserva.reintentarEnSegundos);

  try {
    // authenticate ya comprobó que la cookie existe y es única.
    const resultado = await cuentaService.cambiarPassword(userId, readSessionCookie(req)!, req.body); // validado por cambioPasswordSchema

    // Solo la contraseña actual incorrecta consume el cupo.
    if (resultado === 'CAMBIADA') reserva.exito();
    else if (resultado !== 'PASSWORD_ACTUAL_INCORRECTA') reserva.liberar();

    switch (resultado) {
      case 'CAMBIADA':
        writeLog({ severity: 'INFO', message: 'Contraseña cambiada por su titular', ...camposLog });
        // La sesión actual ya se revocó en la base: la cookie no sirve más.
        clearSessionCookie(res);
        return void res.status(200).json({ success: true, message: 'Contraseña actualizada. Iniciá sesión con la contraseña nueva.' });
      case 'PASSWORD_ACTUAL_INCORRECTA':
        writeLog({ severity: 'WARNING', message: 'Cambio de contraseña rechazado', motivo: 'contraseña actual incorrecta', ...camposLog });
        return void res.status(400).json(PASSWORD_ACTUAL_INCORRECTA);
      case 'CONFLICTO':
        writeLog({ severity: 'WARNING', message: 'Cambio de contraseña rechazado', motivo: 'la contraseña cambió durante el pedido', ...camposLog });
        return void res.status(409).json(CONFLICTO);
      case 'SESION_INVALIDA':
        return void sendAuthError(res, 401, SESION_INVALIDA);
    }
  } catch (err) {
    reserva.liberar();
    if ((err as { statusCode?: number }).statusCode === 429) return sendDemasiadosIntentos(res, 'capacidad', 5);
    next(err);
  }
};

// ─── Sesiones propias ────────────────────────────────────────────────────────
// authenticate ya comprobó que la cookie existe, es única y es de una sesión vigente: identifica la actual.

const cuentaDe = (req: Request) => ({ id: req.user!.id, inmobiliariaId: req.user!.inmobiliariaId ?? null });

export const listarSesiones: RequestHandler = async (req, res, next) => {
  try {
    const sesiones = await cuentaService.listarSesiones(req.user!.id, readSessionCookie(req)!);
    if (!sesiones) return void sendAuthError(res, 401, SESION_INVALIDA);
    res.status(200).json({ success: true, data: { sesiones } });
  } catch (err) {
    next(err);
  }
};

const SESION_NO_ENCONTRADA = { success: false, code: 'NOT_FOUND', message: 'La sesión no existe.' };
// La actual no se cierra por acá: el logout además borra la cookie y avisa a las demás pestañas.
const SESION_ACTUAL = {
  success: false,
  code: 'SESION_ACTUAL',
  message: 'Esta es la sesión que estás usando. Para cerrarla, usá "Cerrar sesión".',
};

export const revocarSesion: RequestHandler = async (req, res, next) => {
  try {
    const { id } = validatedParams(req, sesionPropiaParamsSchema);
    const resultado = await cuentaService.revocarSesionPropia(cuentaDe(req), readSessionCookie(req)!, id);
    switch (resultado) {
      case 'REVOCADA':
        writeLog({ severity: 'INFO', message: 'Sesión cerrada por su titular', userId: req.user!.id, sesionId: id, ...requestLogFields(res) });
        return void res.status(200).json({ success: true, data: { revocada: true } });
      case 'YA_CERRADA':
        return void res.status(200).json({ success: true, data: { revocada: false } });
      case 'NO_ENCONTRADA':
        return void res.status(404).json(SESION_NO_ENCONTRADA);
      case 'SESION_ACTUAL':
        return void res.status(409).json(SESION_ACTUAL);
      case 'SESION_INVALIDA':
        return void sendAuthError(res, 401, SESION_INVALIDA);
    }
  } catch (err) {
    next(err);
  }
};

export const revocarOtrasSesiones: RequestHandler = async (req, res, next) => {
  try {
    const revocadas = await cuentaService.revocarOtrasSesiones(cuentaDe(req), readSessionCookie(req)!);
    if (revocadas === 'SESION_INVALIDA') return void sendAuthError(res, 401, SESION_INVALIDA);
    if (revocadas > 0) writeLog({ severity: 'INFO', message: 'Otras sesiones cerradas por su titular', userId: req.user!.id, sesiones: revocadas, ...requestLogFields(res) });
    res.status(200).json({ success: true, data: { revocadas } });
  } catch (err) {
    next(err);
  }
};
