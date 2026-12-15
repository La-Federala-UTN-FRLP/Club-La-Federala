import { Router } from 'express';
import * as authController from '../controllers/auth.controller';
import { validate } from '../middlewares/validation.middleware';
import { loginSchema, usarEnlaceSchema } from '../validations/auth.validation';
import { loginRateLimiter } from '../middlewares/loginRateLimit.middleware';
import { enlaceRateLimiter } from '../middlewares/enlaceRateLimit.middleware';
import { loginObservation } from '../middlewares/loginObservation.middleware';
import { authenticateSinActividad } from '../middlewares/auth.middleware';

const router = Router();

// Rutas Públicas
// Observación temporal pasiva; el límite por origen sigue contando los bodies inválidos.
router.post('/login', loginObservation, loginRateLimiter, validate(loginSchema), authController.login);

// La credencial del enlace viaja solo en el body: nunca en la URL.
router.post('/activar', enlaceRateLimiter, validate(usarEnlaceSchema), authController.activar);
router.post('/recuperar', enlaceRateLimiter, validate(usarEnlaceSchema), authController.recuperar);

// Sin authenticate: cerrar una sesión ya vencida o inexistente también responde bien.
router.post('/logout', authController.logout);

// Cualquier rol. Consultar la identidad no cuenta como actividad.
router.get('/me', authenticateSinActividad, authController.me);

export const authRoutes = router;
