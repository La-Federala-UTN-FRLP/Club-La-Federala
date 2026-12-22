import { Router } from 'express';
import * as cuentaController from '../controllers/cuenta.controller';
import { authenticate, authorize } from '../middlewares/auth.middleware';
import { validate, validateParams } from '../middlewares/validation.middleware';
import { cambioPasswordSchema, perfilSchema, sesionPropiaParamsSchema } from '../validations/cuenta.validation';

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

// GET /api/cuenta/sesiones
router.get(
    '/sesiones',
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR', 'INMOBILIARIA', 'TECNICO'),
    cuentaController.listarSesiones);

// PATCH /api/cuenta/sesiones/revocar-otras
router.patch(
    '/sesiones/revocar-otras',
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR', 'INMOBILIARIA', 'TECNICO'),
    cuentaController.revocarOtrasSesiones);

// PATCH /api/cuenta/sesiones/:id/revocar
router.patch(
    '/sesiones/:id/revocar',
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR', 'INMOBILIARIA', 'TECNICO'),
    validateParams(sesionPropiaParamsSchema),
    cuentaController.revocarSesion);

export const cuentaRoutes = router;
