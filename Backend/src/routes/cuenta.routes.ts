import { Router } from 'express';
import * as cuentaController from '../controllers/cuenta.controller';
import { authenticate, authorize } from '../middlewares/auth.middleware';
import { validate } from '../middlewares/validation.middleware';
import { cambioPasswordSchema, perfilSchema } from '../validations/cuenta.validation';

// La cuenta propia (D4.3C): cualquier rol, y siempre sobre la cuenta de la sesión. No hay :id.
const router = Router();

// PATCH /api/cuenta/perfil
router.patch(
    '/perfil',
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR', 'INMOBILIARIA', 'TECNICO'),
    validate(perfilSchema),
    cuentaController.actualizarPerfil);

// POST /api/cuenta/password
router.post(
    '/password',
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR', 'INMOBILIARIA', 'TECNICO'),
    validate(cambioPasswordSchema),
    cuentaController.cambiarPassword);

export const cuentaRoutes = router;
