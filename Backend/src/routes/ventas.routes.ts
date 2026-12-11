import { Router } from 'express';
import * as ventaController from '../controllers/venta.controller';
import * as pagoController from '../controllers/pago.controller';
import { validate, validateParams, validateQuery } from '../middlewares/validation.middleware';
import { authenticate, authorize } from '../middlewares/auth.middleware';
import { createVentaSchema, updateVentaSchema, getVentaSchema, queryVentaSchema, queryVentasPorInmobiliariaSchema, patchVentaParamsSchema } from '../validations/venta.validation';
import {
  ventaIdParamSchema,
  createPlanPagoSchema,
  reemplazarPlanPagoSchema,
  corregirMontoVentaSchema,
  registrarPagoSchema,
  aplicarRecargoSchema,
} from '../validations/pago.validation';

const router = Router();

// GET /api/Ventas
// Filtros soportados: loteId, estado, estadoOperativo (ver controller)
router.get(
    '/', 
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR'),
    validateQuery(queryVentaSchema),
    ventaController.obtenerTodos);

// GET /api/Ventas/inmobiliaria/:id
router.get(
    '/inmobiliaria/:id',
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR', 'INMOBILIARIA'),
    validateParams(getVentaSchema),
    validateQuery(queryVentasPorInmobiliariaSchema),
    ventaController.obtenerVentasPorInmobiliaria);

// GET /api/Ventas/:id
router.get(
    '/:id',
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR'),
    validateParams(getVentaSchema),
    ventaController.obtenerVentaPorId);

// POST /api/Ventas
router.post(
    '/', 
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR'),
    validate(createVentaSchema), 
    ventaController.crearVenta);

// PUT /api/Ventas/:id
router.put(
    '/:id',
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR'),
    validateParams(getVentaSchema),
    validate(updateVentaSchema),
    ventaController.actualizarVenta);

// PATCH /api/Ventas/:id/eliminar
// Baja operativa: solo staff (INMOBILIARIA no elimina ventas, ni siquiera las propias).
router.patch(
    '/:id/eliminar',
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR'),
    validateParams(patchVentaParamsSchema),
    ventaController.eliminarVenta
);

// PATCH /api/Ventas/:id/reactivar
// Reactivación: solo staff (INMOBILIARIA no reactiva ventas, ni siquiera las propias).
router.patch(
    '/:id/reactivar',
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR'),
    validateParams(patchVentaParamsSchema),
    ventaController.reactivarVenta
);

// --- Submódulo Pagos ---

// GET /api/ventas/:ventaId/pagos
router.get(
    '/:ventaId/pagos',
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR'),
    validateParams(ventaIdParamSchema),
    pagoController.obtenerContextoPagos);

// POST /api/ventas/:ventaId/pagos/recargo
router.post(
    '/:ventaId/pagos/recargo',
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR'),
    validateParams(ventaIdParamSchema),
    validate(aplicarRecargoSchema),
    pagoController.aplicarRecargoManual);

// POST /api/ventas/:ventaId/pagos
router.post(
    '/:ventaId/pagos',
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR'),
    validateParams(ventaIdParamSchema),
    validate(registrarPagoSchema),
    pagoController.registrarPago);

// POST /api/ventas/:ventaId/pagos/plan/corregir-monto (AI-063): mismos roles que el reemplazo del
// plan, que es la operación que extiende; PUT /ventas no cambia el monto de una venta con plan.
router.post(
    '/:ventaId/pagos/plan/corregir-monto',
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR'),
    validateParams(ventaIdParamSchema),
    validate(corregirMontoVentaSchema),
    pagoController.corregirMontoVenta);

// POST /api/ventas/:ventaId/pagos/plan/reemplazar (antes que /plan para no colisionar rutas)
router.post(
    '/:ventaId/pagos/plan/reemplazar',
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR'),
    validateParams(ventaIdParamSchema),
    validate(reemplazarPlanPagoSchema),
    pagoController.reemplazarPlanPago);

// POST /api/ventas/:ventaId/pagos/plan
router.post(
    '/:ventaId/pagos/plan',
    authenticate,
    authorize('ADMINISTRADOR', 'GESTOR'),
    validateParams(ventaIdParamSchema),
    validate(createPlanPagoSchema),
    pagoController.crearPlanPagoInicial);

export const ventaRoutes = router;
