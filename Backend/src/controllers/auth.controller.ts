import { RequestHandler } from 'express';
import { login as loginService, obtenerUsuarioAutenticado } from '../services/auth.service';
import { revocarSesion } from '../services/sesion.service';
import { LoginRequest } from '../types/auth.types';
import { loginLimits } from '../utils/loginLimits';
import { clearSessionCookie, readSessionCookie, setSessionCookie } from '../utils/sessionCookie';
import { requestLogFields } from '../utils/structuredLog';
import { SESION_INVALIDA, sendAuthError } from '../middlewares/auth.middleware';
import { sendLoginRateLimited } from '../middlewares/loginRateLimit.middleware';

export const login: RequestHandler = async (req, res, next) => {
  const datos = req.body as LoginRequest; // validado por loginSchema: el email ya está normalizado
  const reserva = loginLimits.reservar(datos.email);
  if (!reserva.permitido) return sendLoginRateLimited(res, reserva.motivo, reserva.reintentarEnSegundos);

  try {
    const { user, credencial } = await loginService(datos, {
      credencialAnterior: readSessionCookie(req),
      camposLog: requestLogFields(res),
    });
    reserva.exito();
    setSessionCookie(res, credencial);
    res.status(200).json({ success: true, data: { user } });
  } catch (err) {
    const { statusCode } = err as { statusCode?: number };
    // Solo las credenciales rechazadas consumen el cupo: no un fallo interno ni la falta de capacidad.
    if (statusCode !== 401) reserva.liberar();
    if (statusCode === 429) return sendLoginRateLimited(res, 'capacidad', 5);
    next(err);
  }
};

// Si la base falla responde 500 y conserva la cookie: la sesión sigue abierta y se puede reintentar.
export const logout: RequestHandler = async (req, res, next) => {
  try {
    const credencial = readSessionCookie(req);
    if (credencial) await revocarSesion(credencial);
    clearSessionCookie(res);
    res.status(204).end();
  } catch (err) {
    next(err);
  }
};

export const me: RequestHandler = async (req, res, next) => {
  try {
    const user = await obtenerUsuarioAutenticado(req.user!.id);
    if (!user) return void sendAuthError(res, 401, SESION_INVALIDA);
    res.status(200).json({ success: true, data: { user } });
  } catch (err) {
    next(err);
  }
};
