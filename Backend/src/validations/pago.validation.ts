// src/validations/pago.validation.ts
import { z } from 'zod';
import { ventaIdParamsSchema, INT4_MAX } from './params.validation';
import { idDelBody, numeroDelBody } from './body.validation';
import { igualesImportes, montoEsperadoCuotas, sumarImportes } from '../domain/pagoState/pagoState.rules';

// Helpers reutilizables (mismo estilo que reserva.validation.ts). Política compartida de
// body.validation.ts: sin z.coerce.number(), que convertía null, "", false, true y "1e2" en 0, 1 o 100.
//
// Decimal(12,2) (#401, AI-064): un importe con más de dos decimales se redondeaba al guardarlo, pero
// la cuota se calculaba con el valor sin redondear. Un pago de 0,004 quedaba registrado por 0,00 y uno
// de 0,005 por 0,01 sin bajar el saldo. Se rechaza, como ya ocurría con montoNuevo y con el precio
// promocional. La comparación tolera el error de representación (0,1 + 0,2), no un tercer decimal.
const hastaDosDecimales = (v: number) => Math.abs(v * 100 - Math.round(v * 100)) < 1e-6;
const MENSAJE_DOS_DECIMALES = 'El monto admite hasta dos decimales';
const dineroPositivo = numeroDelBody('El monto debe ser un número')
  .pipe(z.number().positive('El monto debe ser mayor a 0'))
  .refine(hastaDosDecimales, MENSAJE_DOS_DECIMALES);
const dinero = numeroDelBody('El monto debe ser un número')
  .pipe(z.number().min(0, 'El monto no puede ser negativo'))
  .refine(hastaDosDecimales, MENSAJE_DOS_DECIMALES);

const isoDate = z
  .union([
    z.string().refine((v) => !Number.isNaN(Date.parse(v)), 'Fecha inválida'),
    z.date()
  ])
  .transform((v) => (v instanceof Date ? v.toISOString() : new Date(v).toISOString()));

// Enums válidos del submódulo Pagos
const tipoFinanciacionEnum = z.enum(['CONTADO', 'ANTICIPO_CUOTAS', 'CUOTAS_FIJAS', 'PERSONALIZADO']);
const monedaEnum = z.enum(['ARS', 'USD']);
const tipoCuotaEnum = z.enum(['ANTICIPO', 'CUOTA', 'OTRO']);
const medioPagoEnum = z.enum(['EFECTIVO', 'TRANSFERENCIA', 'DEPOSITO', 'CHEQUE', 'OTRO']);

// Params: ventaId (política común de IDs de path)
export const ventaIdParamSchema = ventaIdParamsSchema;

// Cuota dentro del body de creación de plan
const cuotaInputSchema = z.object({
  // Contador de cuota dentro del plan: no es una PK, conserva sus reglas de entero positivo.
  numeroCuota: numeroDelBody('El número de cuota debe ser un número').pipe(
    z.number().int('El número de cuota debe ser entero').positive('El número de cuota debe ser positivo').max(INT4_MAX, 'El número de cuota es demasiado grande'),
  ),
  tipoCuota: tipoCuotaEnum,
  fechaVencimiento: isoDate,
  montoOriginal: dineroPositivo,
  descripcion: z.string().trim().optional(),
});

// Campos comunes plan + cuotas (sin moneda ni monto total; sirve para creación y reemplazo)
const planPagoCuotasBodyShape = {
  nombre: z.string().min(1, 'El nombre del plan es obligatorio').max(100, 'El nombre del plan es demasiado largo').trim(),
  tipoFinanciacion: tipoFinanciacionEnum,
  cantidadCuotas: numeroDelBody('La cantidad de cuotas debe ser un número').pipe(
    z.number().int('La cantidad de cuotas debe ser un entero').positive('La cantidad de cuotas debe ser positiva').max(INT4_MAX, 'La cantidad de cuotas es demasiado grande'),
  ),
  fechaInicio: isoDate,
  cuotas: z.array(cuotaInputSchema).min(1, 'Debe incluir al menos una cuota'),
  descripcion: z.string().trim().optional(),
  montoAnticipo: dinero.optional(),
  observaciones: z.string().trim().optional(),
};

/** Base reutilizable: reglas que no dependen del monto total planificado */
export const planPagoCuotasBaseSchema = z.object(planPagoCuotasBodyShape)
  .refine((data) => {
    if (data.tipoFinanciacion !== 'CONTADO') return true;
    return (data.montoAnticipo ?? 0) === 0;
  }, {
    message: 'Para Contado, el anticipo no aplica y debe ser 0',
    path: ['montoAnticipo'],
  })
  .refine((data) => {
    if (data.tipoFinanciacion !== 'ANTICIPO_CUOTAS') return true;
    const anticipo = data.montoAnticipo ?? 0;
    return anticipo > 0;
  }, {
    message: 'Para Anticipo + cuotas, el anticipo es obligatorio y debe ser mayor a 0',
    path: ['montoAnticipo'],
  })
  .refine((data) => data.cantidadCuotas === data.cuotas.length, {
    message: 'La cantidad de cuotas debe coincidir con el número de cuotas enviadas',
    path: ['cantidadCuotas'],
  })
  .refine((data) => {
    const numeros = data.cuotas.map((c) => c.numeroCuota);
    return new Set(numeros).size === numeros.length;
  }, {
    message: 'No se permiten números de cuota repetidos',
    path: ['cuotas'],
  })
  .superRefine((data, ctx) => {
    const toUtcMidnight = (iso: string) => {
      const d = new Date(iso);
      return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    };
    const fechaInicioTs = toUtcMidnight(data.fechaInicio);
    data.cuotas.forEach((c, i) => {
      const fechaVtoTs = toUtcMidnight(c.fechaVencimiento);
      if (fechaVtoTs < fechaInicioTs) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: 'La fecha de vencimiento de la cuota no puede ser anterior a la fecha de inicio del plan',
          path: ['cuotas', i, 'fechaVencimiento'],
        });
      }
    });
  });

// Body: crear plan de pago inicial
export const createPlanPagoSchema = planPagoCuotasBaseSchema
  .safeExtend({
    // AI-071: moneda propia del plan, elegible al crearlo; si no viene, el servicio usa la de la venta.
    moneda: monedaEnum.optional(),
    montoTotalPlanificado: dineroPositivo,
  })
  .refine((data) => {
    const anticipo = data.montoAnticipo ?? 0;
    return data.montoTotalPlanificado >= anticipo;
  }, {
    message: 'El monto total planificado debe ser mayor o igual al anticipo',
    path: ['montoAnticipo'],
  })
  .refine((data) => {
    if (data.tipoFinanciacion !== 'ANTICIPO_CUOTAS') return true;
    const anticipo = data.montoAnticipo ?? 0;
    return anticipo < data.montoTotalPlanificado;
  }, {
    message: 'El anticipo debe ser menor al monto total planificado',
    path: ['montoAnticipo'],
  })
  .superRefine((data, ctx) => {
    // #401 (AI-064): igualdad exacta en centavos, sin tolerancia. Un centavo de más o de menos cambia la
    // deuda; la tolerancia anterior (0,01 sobre `number`) aceptaba esa diferencia según la magnitud.
    const montoEsperado = montoEsperadoCuotas(data.tipoFinanciacion, data.montoTotalPlanificado, data.montoAnticipo ?? 0);
    const sumaCuotas = sumarImportes(...data.cuotas.map((c) => c.montoOriginal));
    if (!igualesImportes(sumaCuotas, montoEsperado)) {
      const diferencia = sumarImportes(sumaCuotas, -montoEsperado);
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message:
          `La suma de las cuotas (${sumaCuotas.toFixed(2)}) no coincide con el monto esperado (${montoEsperado.toFixed(2)}): ` +
          `${diferencia > 0 ? 'sobran' : 'faltan'} ${Math.abs(diferencia).toFixed(2)}`,
        path: ['cuotas'],
      });
    }
  });

/**
 * Reemplazo de plan: mismo cuerpo que creación salvo moneda (opcional, solo para verificación)
 * y sin montoTotalPlanificado (el servidor usa el saldo pendiente real del plan vigente).
 * planVigenteEsperadoId (#399): id del plan vigente que el operador estaba viendo al preparar el
 * reemplazo. Si otra operación lo reemplazó entre tanto, el servidor responde 409 en lugar de
 * reemplazar un plan distinto.
 */
export const MOTIVO_MAX = 500;

/** Motivo de una versión nueva del plan (AI-063): texto libre recortado, obligatorio y acotado. */
const motivoSchema = z
  .string({ message: 'El motivo es obligatorio: indicá por qué se crea la nueva versión del plan' })
  .trim()
  .min(1, 'El motivo es obligatorio: indicá por qué se crea la nueva versión del plan')
  .max(MOTIVO_MAX, `El motivo no puede superar los ${MOTIVO_MAX} caracteres`);

/**
 * Origen elegido por el operador al reemplazar el plan (AI-063). INICIAL lo asigna solo el alta y
 * CORRECCION_MONTO solo la corrección de monto: el reemplazo genérico no los acepta. Un cliente que
 * no envía origen ni motivo (frontend anterior) recibe 400 sin escrituras.
 */
const origenReemplazoEnum = z.enum(['CORRECCION', 'REFINANCIACION'], {
  message: 'Indicá si la nueva versión es una corrección del plan o una refinanciación (si no ves esa opción, actualizá la página)',
});

export const reemplazarPlanPagoSchema = planPagoCuotasBaseSchema.safeExtend({
  moneda: monedaEnum.optional(),
  planVigenteEsperadoId: idDelBody('del plan vigente que se reemplaza'),
  origen: origenReemplazoEnum,
  motivo: motivoSchema,
});

/**
 * Corrección del monto de una venta INICIADA sin pagos ni recargos (AI-063, RN-008). El operador
 * confirma el monto y el plan que estaba viendo (`montoEsperado`, `planVigenteEsperadoId`): si
 * cambiaron, 409. El servidor calcula el capital (monto nuevo − seña de la reserva) y valida el
 * cronograma contra él; la moneda es la del plan vigente.
 */
export const corregirMontoVentaSchema = planPagoCuotasBaseSchema.safeExtend({
  montoEsperado: dineroPositivo,
  // Decimal(12,2): hasta dos decimales (dineroPositivo) y dentro del rango de la columna.
  montoNuevo: dineroPositivo
    .pipe(z.number().max(9_999_999_999.99, 'El monto es demasiado grande')),
  planVigenteEsperadoId: idDelBody('del plan vigente que se corrige'),
  motivo: motivoSchema,
  // AI-080 (opción C): importe del nuevo plan, solo si la seña está en otra moneda que la venta. Si no,
  // el servidor lo calcula (monto nuevo − seña) y rechaza que venga (400).
  montoTotalPlanificado: dineroPositivo
    .pipe(z.number().max(9_999_999_999.99, 'El monto es demasiado grande'))
    .optional(),
});

// Body: registrar pago sobre una cuota
export const registrarPagoSchema = z.object({
  cuotaId: idDelBody('de la cuota'),
  fechaPago: isoDate,
  monto: dineroPositivo,
  medioPago: medioPagoEnum,
  referencia: z.string().trim().optional(),
  observacion: z.string().trim().optional(),
});

// Body: aplicar recargo manual (importe final acumulativo sobre la cuota)
export const aplicarRecargoSchema = z.object({
  cuotaId: idDelBody('de la cuota'),
  montoRecargo: dineroPositivo,
});
