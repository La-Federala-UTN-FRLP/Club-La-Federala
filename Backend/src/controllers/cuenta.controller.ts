import { RequestHandler, Response } from 'express';
import * as cuentaService from '../services/cuenta.service';
import { SESION_INVALIDA, sendAuthError } from '../middlewares/auth.middleware';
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
