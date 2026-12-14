import { z } from 'zod';
import { idParamsSchema, positiveIntString } from './params.validation';
import { booleanQuery } from './query.validation';
import { idDelBody, numeroDelBody, INT4_MAX, tieneAlgunCampo, ACTUALIZAR_SIN_CAMPOS } from './body.validation';

// **Schemas de validacion para Lote**

export const MENSAJE_COPROPIETARIOS_DUPLICADOS = 'La lista de copropietarios no puede repetir personas';
export const MENSAJE_COPROPIETARIOS_ESPERADOS_DUPLICADOS = 'La lista de copropietarios esperados no puede repetir personas';
export const MENSAJE_PRINCIPAL_COMO_COPROPIETARIO =
  'El propietario principal no puede figurar también como copropietario';

// Partida inmobiliaria de ARBA (#429). Texto, no número: conserva ceros a la izquierda, guiones y barras.
// Una partida con su partido y dígito verificador ocupa unos 12 caracteres (062-012345-6): 30 deja margen
// para otras formas de escribirla sin admitir texto libre.
export const PARTIDA_MAX = 30;
export const MENSAJE_PARTIDA_LARGA = `El número de partida no puede superar los ${PARTIDA_MAX} caracteres`;
export const MENSAJE_PARTIDA_CARACTERES = 'El número de partida solo puede tener dígitos, guiones y barras';

const partidaTexto = z
  .string({ message: 'El número de partida debe ser un texto' })
  .trim()
  .max(PARTIDA_MAX, MENSAJE_PARTIDA_LARGA)
  .regex(/^[\d/-]*$/, MENSAJE_PARTIDA_CARACTERES);

// Copropietarios (#427): IDs con la política común del body (enteros positivos int4, sin coerciones)
// y sin repetidos. Que existan y que no incluyan al principal vigente lo decide el service.
const copropietarioIdsSchema = z
  .array(idDelBody('del copropietario'), { message: 'copropietarioIds debe ser una lista de IDs de personas' })
  .refine((ids) => new Set(ids).size === ids.length, { message: MENSAJE_COPROPIETARIOS_DUPLICADOS });

// Copropietarios que vio el formulario al abrirse (PR #433): misma política de IDs y sin repetidos.
// [] significa "sin copropietarios"; el orden no importa. No se escriben.
const copropietarioIdsEsperadosSchema = z
  .array(idDelBody('del copropietario esperado'), { message: 'copropietarioIdsEsperados debe ser una lista de IDs de personas' })
  .refine((ids) => new Set(ids).size === ids.length, { message: MENSAJE_COPROPIETARIOS_ESPERADOS_DUPLICADOS });

/** Con principal y copropietarios en el mismo body, el principal no puede estar en la lista. */
const principalFueraDeCopropietarios = (data: { propietarioId?: number; copropietarioIds?: number[] }) =>
  data.propietarioId === undefined || !data.copropietarioIds?.includes(data.propietarioId);
const PRINCIPAL_EN_COPROPIETARIOS = { message: MENSAJE_PRINCIPAL_COMO_COPROPIETARIO, path: ['copropietarioIds'] };

// Campos de Lote sin defaults: base común de creación y actualización.
// Los defaults van solo en createLoteSchema; en Zod 4 un .default() sobrevive a .partial()
// y un update parcial terminaría escribiendo valores que el cliente no envió.
export const baseLoteSchema = z.object({
  // Números e IDs del body: política compartida (body.validation.ts). Sin z.coerce.number(), que
  // convertía null, "", false y [] en 0, true en 1 y "1e2" en 100. Las reglas de dominio no cambian.
  numero: numeroDelBody('El número de lote debe ser un número').pipe(
    z.number().int('El número de lote debe ser un número entero').positive('El número de lote debe ser positivo').max(INT4_MAX, 'El número de lote es demasiado grande'),
  ),
  fraccionId: idDelBody('de la fracción'),
  numPartido: numeroDelBody('El número de partido debe ser un número').pipe(
    z.number().int('El número de partido debe ser un número entero').max(INT4_MAX, 'El número de partido es demasiado grande'),
  ),
  // Vacía o null = sin partida (se guarda null): así el editor la puede borrar.
  partida: partidaTexto.transform((valor) => valor || null).nullable().optional(),
  superficie: numeroDelBody('La superficie debe ser un número').pipe(z.number().min(0, 'La superficie no puede ser negativa')).optional(),
  estado: z.enum(['Disponible', 'Reservado', 'Vendido', 'No Disponible', 'En Promoción']).optional(), // ALQUILADO removido como estado
  subestado: z.enum(['En Construccion', 'No Construido', 'Construido']),
  tipo: z.enum(['Lote Venta', 'Espacio Comun']), // Lote Venta o Espacio Común
  precio: numeroDelBody('El precio debe ser un número').pipe(z.number().min(0, 'El precio no puede ser negativo')).optional(),
  ocupacion: z.enum(['ALQUILADO', 'NO_ALQUILADO']).optional(), // Nueva dimensión de ocupación
  // Booleanos JSON estrictos: z.coerce.boolean() convertía "false" en true.
  alquiler: z.boolean().optional(), // LEGACY: mantener para compatibilidad, pero preferir ocupacion
  deuda: z.boolean().optional(),
  nombreEspacioComun: z.string().max(100, 'El nombre es demasiado largo').optional(),
  capacidad: numeroDelBody('La capacidad debe ser un número').pipe(z.number().int('La capacidad debe ser un número entero').min(0, 'La capacidad no puede ser negativa').max(INT4_MAX, 'La capacidad es demasiado grande')).optional(), // Lote.capacidad es Int en Prisma
  descripcion: z.string().optional(),
  propietarioId: idDelBody('del propietario'),
  // Copropietarios (#427): IDs de Persona además del propietario principal. En PUT reemplaza el
  // conjunto completo; si no viene, los existentes no se tocan. [] los quita a todos.
  copropietarioIds: copropietarioIdsSchema.optional(),
  inquilinoId: idDelBody('del inquilino').optional(),
  ubicacionId: idDelBody('de la ubicación').optional(),
  // Campos para crear ubicación: calle (enum) y numeroCalle (número)
  calle: z.enum(['REINAMORA', 'MACA', 'ZORZAL', 'CAUQUEN', 'ALONDRA', 'JACANA', 'TACUARITO', 'JILGUERO', 'GOLONDRINA', 'CALANDRIA', 'AGUILAMORA', 'LORCA', 'MILANO']).optional(),
  numeroCalle: numeroDelBody('El número de calle debe ser un número').pipe(
    z.number().int('El número de calle debe ser un número entero').positive('El número de calle debe ser positivo').max(INT4_MAX, 'El número de calle es demasiado grande'),
  ).optional(),
});

// Para crear un nuevo Lote (numPartido toma 62 si no se envía). El alta habitual solo admite
// Disponible o No Disponible: los demás estados resultan de su operación (R-01, decisión aprobada).
export const createLoteSchema = baseLoteSchema.extend({
  numPartido: baseLoteSchema.shape.numPartido.default(62),
  estado: z.enum(['Disponible', 'No Disponible'], {
    message: 'Un lote nuevo solo puede crearse Disponible o No Disponible: los demás estados resultan de su operación',
  }).optional(),
}).refine(principalFueraDeCopropietarios, PRINCIPAL_EN_COPROPIETARIOS);

// Para actualizar un Lote (todos los campos opcionales y sin defaults: lo no enviado no se toca)
// El body validado debe traer al menos un campo (un {} o solo claves ajenas es un update vacío: 400).
// Valores que el formulario vio al abrirse (#396): no se escriben; si no coinciden con los vigentes
// (otra operación cambió el lote mientras tanto), la actualización responde 409 sin escribir nada.
export const updateLoteSchema = baseLoteSchema.partial().extend({
  estadoEsperado: z.enum(['Disponible', 'Reservado', 'Vendido', 'No Disponible', 'En Promoción', 'Con Prioridad']).optional(),
  precioEsperado: numeroDelBody('El precio esperado debe ser un número').pipe(z.number().min(0, 'El precio esperado no puede ser negativo')).nullable().optional(),
  alquilerActivoEsperadoId: idDelBody('del alquiler activo esperado').nullable().optional(),
  // Titularidad que vio el formulario (PR #433): obligatorios los dos con propietarioId o copropietarioIds
  // (400 si faltan, lo decide el service como los demás esperados); si no es la vigente, 409.
  propietarioEsperadoId: idDelBody('del propietario esperado').optional(),
  copropietarioIdsEsperados: copropietarioIdsEsperadosSchema.optional(),
}).refine(tieneAlgunCampo, ACTUALIZAR_SIN_CAMPOS)
  // Si el body trae solo uno de los dos, el service lo compara contra el valor vigente del lote.
  .refine(principalFueraDeCopropietarios, PRINCIPAL_EN_COPROPIETARIOS);

// Para obtener un Lote por ID (política común de IDs de path)
export const getLoteSchema = idParamsSchema;

// Para eliminar un Lote por ID (igual que obtener)
export const deleteLoteSchema = getLoteSchema;

// Para filtrar lotes por varios parámetros (GET /api/lotes).
// El controller pasa el resultado validado al service, así que lo que el service lee tiene que
// estar declarado acá: Zod descarta las claves que el schema no declara. IDs con la política
// común (positiveIntString) y deudor como booleano estricto ("true" | "false").
export const queryLoteSchema = z.object({
  estado: z.enum(['Disponible', 'Reservado', 'Vendido', 'No Disponible', 'En Promoción']).optional(), // ALQUILADO removido
  subestado: z.enum(['En Construccion', 'No Construido', 'Construido']).optional(),
  tipo: z.enum(['Lote Venta', 'Espacio Comun']).optional(),
  ocupacion: z.enum(['ALQUILADO', 'NO_ALQUILADO']).optional(), // Nuevo filtro de ocupación
  propietarioId: positiveIntString.optional(),
  ubicacionId: positiveIntString.optional(),
  deudor: booleanQuery.optional(),
  // Texto contenido en la partida (#429). Vacío no es un filtro: 400, como el resto de los filtros.
  partida: partidaTexto.min(1, 'La partida a buscar no puede estar vacía').optional(),
});
