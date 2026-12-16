import { Router } from 'express';
import * as usuarioController from '../controllers/usuario.controller';
import { validate, validateParams } from '../middlewares/validation.middleware';
import { authenticate, authorize } from '../middlewares/auth.middleware';
import { createUsuarioSchema, updateUsuarioSchema, getUsuarioSchema } from '../validations/usuario.validation';

const router = Router();

// GET /api/Usuarios
router.get(
    '/', 
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR'),
    usuarioController.obtenerTodosUsuarios);

// GET /api/Usuarios/:id
router.get(
    '/:id',
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR'),
    validateParams(getUsuarioSchema),
    usuarioController.obtenerUsuarioPorId);

// POST /api/Usuarios
router.post(
    '/', 
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR'),
    validate(createUsuarioSchema), 
    usuarioController.crearUsuario);

// PUT /api/Usuarios/:id
router.put(
    '/:id', 
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR'),
    validateParams(getUsuarioSchema),
    validate(updateUsuarioSchema),
    usuarioController.actualizarUsuario);

// No hay DELETE: una cuenta se desactiva y conserva su identidad y su historial.
// Qué cuentas puede administrar cada rol lo decide usuario.service.

// PATCH /api/Usuarios/:id/desactivar
router.patch(
    '/:id/desactivar',
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR'),
    validateParams(getUsuarioSchema),
    usuarioController.desactivarUsuario);

// PATCH /api/Usuarios/:id/reactivar
router.patch(
    '/:id/reactivar',
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR'),
    validateParams(getUsuarioSchema),
    usuarioController.reactivarUsuario);

// POST /api/Usuarios/:id/enlaces/activacion
router.post(
    '/:id/enlaces/activacion',
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR'),
    validateParams(getUsuarioSchema),
    usuarioController.emitirEnlaceActivacion);

// POST /api/Usuarios/:id/enlaces/recuperacion
router.post(
    '/:id/enlaces/recuperacion',
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR'),
    validateParams(getUsuarioSchema),
    usuarioController.emitirEnlaceRecuperacion);

// PATCH /api/Usuarios/:id/enlaces/revocar
router.patch(
    '/:id/enlaces/revocar',
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR'),
    validateParams(getUsuarioSchema),
    usuarioController.revocarEnlaces);

export const usuarioRoutes = router;