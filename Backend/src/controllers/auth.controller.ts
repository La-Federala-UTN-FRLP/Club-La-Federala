import { RequestHandler } from 'express';
import type { TipoEnlaceAcceso } from '../generated/prisma';
import { login as loginService, obtenerUsuarioAutenticado } from '../services/auth.service';
import { consumirEnlace } from '../services/enlaceAcceso.service';
import { revocarSesion } from '../services/sesion.service';
import { LoginRequest, UsarEnlaceRequest } from '../types/auth.types';
import { loginLimits } from '../utils/loginLimits';
import { clearSessionCookie, readSessionCookie, setSessionCookie } from '../utils/sessionCookie';
import { requestLogFields } from '../utils/structuredLog';
import { SESION_INVALIDA, sendAuthError } from '../middlewares/auth.middleware';
import { marcarEnlaceConsultado, sendEnlaceRateLimited } from '../middlewares/enlaceRateLimit.middleware';
import { esCredencial } from '../utils/credencial';
import { etiquetaDispositivo } from '../utils/dispositivo';
import { sendLoginRateLimited } from '../middlewares/loginRateLimit.middleware';

export const login: RequestHandler = async (req, res, next) => {
  const datos = req.body as LoginRequest; // validado por loginSchema: el email ya está normalizado
  const reserva = loginLimits.reservar(datos.email);
  if (!reserva.permitido) return sendLoginRateLimited(res, reserva.motivo, reserva.reintentarEnSegundos);

  try {
    const { user, credencial } = await loginService(datos, {
      credencialAnterior: readSessionCookie(req),
      dispositivo: etiquetaDispositivo(req.get('User-Agent')),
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

// No inicia sesión ni devuelve datos de la cuenta. Todos los rechazos del enlace responden igual: no dicen
// si existió, venció, se usó o se revocó.
const usarEnlace = (tipo: TipoEnlaceAcceso, message: string): RequestHandler => async (req, res, next) => {
  const { token, password } = req.body as UsarEnlaceRequest; // validado por usarEnlaceSchema
  // Solo un token con forma de credencial llega a la base; su rechazo cuenta para el límite general.
  if (esCredencial(token)) marcarEnlaceConsultado(res);
  try {
    if (!(await consumirEnlace(tipo, token, password))) {
      return void res.status(400).json({
        success: false,
        code: 'ENLACE_INVALIDO',
        message: 'El enlace no es válido o ya no está disponible. Pedí uno nuevo a la administración.',
      });
    }
    res.status(200).json({ success: true, message });
  } catch (err) {
    if ((err as { statusCode?: number }).statusCode === 429) return sendEnlaceRateLimited(req, res, 'capacidad', 5);
    next(err);
  }
};

export const activar = usarEnlace('ACTIVACION', 'Cuenta activada. Ya podés iniciar sesión.');
export const recuperar = usarEnlace('RECUPERACION', 'Contraseña actualizada. Ya podés iniciar sesión.');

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
