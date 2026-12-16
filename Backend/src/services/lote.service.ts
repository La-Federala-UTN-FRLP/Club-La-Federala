import { DeleteLoteResponse, TipoLote as TipoLoteDto, EstadoLoteOpc as EstadoLoteDto, SubestadoLote as SubestadoLoteDto} from '../types/interfacesCCLF.d';
import { Lote, TipoLote as TipoLotePrisma, EstadoLote as EstadoLotePrisma, SubestadoLote as SubestadoLotePrisma, EstadoVenta as EstadoVentaPrisma} from '../generated/prisma';
import prisma from '../config/prisma';
import { Prisma } from '../generated/prisma';
import { cancelActivesOnNoDisponible } from '../domain/loteState/loteState.effects';
import {
  evaluarTransicionManualLote,
  whereReservaOcupaLote,
  whereVentaOcupaLote,
  type OperacionesVigentesLote,
} from '../domain/loteState/loteState.rules';
import { bloquearLote, type LoteBloqueado } from './loteLock';
import { estadoAlHabilitarLote } from './promocion.service';

// --------- DTO <-> PRISMA maps ----------
const tipoLoteToPrisma = (t: TipoLoteDto | undefined): TipoLotePrisma => {
  if (!t) {
    throw new Error('Tipo de lote no puede ser undefined');
  }
  const map: Record<TipoLoteDto, TipoLotePrisma> = {
    'Lote Venta': 'LOTE_VENTA',
    'Espacio Comun': 'ESPACIO_COMUN',
  };
  const result = map[t];
  if (!result) {
    throw new Error(`Tipo de lote inválido: ${t}`);
  }
  return result;
};
const estadoLoteDtoToPrismaMap: Record<EstadoLoteDto, EstadoLotePrisma> = {
  'Disponible': 'DISPONIBLE',
  'Reservado': 'RESERVADO',
  'Vendido': 'VENDIDO',
  'No Disponible': 'NO_DISPONIBLE',
  'Alquilado': 'ALQUILADO',
  'En Promoción': 'EN_PROMOCION',
  'Con Prioridad': 'CON_PRIORIDAD',
};

function isEstadoLoteDtoLabel(value: string): value is EstadoLoteDto {
  return Object.prototype.hasOwnProperty.call(estadoLoteDtoToPrismaMap, value);
}

const estadoLoteToPrisma = (e: string | EstadoLoteDto | undefined): EstadoLotePrisma | undefined => {
  if (!e) return undefined;
  if (!isEstadoLoteDtoLabel(e)) return undefined;
  return estadoLoteDtoToPrismaMap[e];
};
const subestadoLoteToPrisma = (s: SubestadoLoteDto | undefined): SubestadoLotePrisma | undefined => {
  if (!s) return undefined;
  const map: Record<SubestadoLoteDto, SubestadoLotePrisma> = {
    'En Construccion': 'EN_CONSTRUCCION',
    'No Construido': 'NO_CONSTRUIDO',
    'Construido': 'CONSTRUIDO',
  };
  return map[s];
};

const restrictedLoteFields = ['deuda', 'Venta', 'venta', 'Ventas', 'ventas', 'reserva', 'Reserva', 'reservas', 'Reservas'] as const;

function stripFieldsForTecnico<T>(lote: T): T {
  if (!lote) return lote;
  const sanitized: Record<string, any> = { ...(lote as Record<string, any>) };
  restrictedLoteFields.forEach((field) => {
    if (field in sanitized) {
      delete sanitized[field];
    }
  });
  return sanitized as T;
}

// Persona sin documento (identificadorTipo/Valor): se mantienen nombre y razón social.
function sinDocumento<T>(persona: T): T {
  if (!persona || typeof persona !== 'object') return persona;
  const { identificadorTipo: _tipo, identificadorValor: _valor, ...resto } = persona as Record<string, any>;
  return resto as T;
}

// INMOBILIARIA: lo mismo que se le oculta a TECNICO (deuda, ventas, reservas), los documentos de
// propietario, copropietarios e inquilino y el titular de las prioridades que no son de su inmobiliaria.
function stripFieldsForInmobiliaria<T>(lote: T, inmobiliariaId?: number | null): T {
  if (!lote) return lote;
  const sanitized: Record<string, any> = stripFieldsForTecnico(lote) as Record<string, any>;
  if (sanitized.propietario) sanitized.propietario = sinDocumento(sanitized.propietario);
  if (Array.isArray(sanitized.copropietarios)) sanitized.copropietarios = sanitized.copropietarios.map(sinDocumento);
  if (sanitized.inquilino) sanitized.inquilino = sinDocumento(sanitized.inquilino);
  if (sanitized.alquilerActivo) {
    sanitized.alquilerActivo = { ...sanitized.alquilerActivo, inquilino: sinDocumento(sanitized.alquilerActivo.inquilino) };
  }
  if (Array.isArray(sanitized.alquileres)) {
    sanitized.alquileres = sanitized.alquileres.map((a: any) => ({ ...a, inquilino: sinDocumento(a.inquilino) }));
  }
  // Prioridad de otra inmobiliaria o del Club: el lote sigue CON_PRIORIDAD, pero sin titular.
  // Propia = ownerType INMOBILIARIA y su tenant (mismo criterio que prioridad.service).
  if (Array.isArray(sanitized.prioridad)) {
    sanitized.prioridad = sanitized.prioridad.map((p: any) =>
      inmobiliariaId != null && p.ownerType === 'INMOBILIARIA' && p.inmobiliariaId === inmobiliariaId ? p : { id: p.id });
  }
  return sanitized as T;
}

function normalizeSuperficie(payload: any) {
  // Función mantenida por compatibilidad, pero ya no valida frente/fondo
  // La superficie se maneja directamente en el payload
  // Esta función puede eliminarse en el futuro si no se usa en otros lugares
}

// ===================
// Funciones auxiliares para Alquileres y Ocupación
// ===================

// Calcular ocupación de un lote (derivada de alquiler activo)
export type OcupacionLote = 'ALQUILADO' | 'NO_ALQUILADO';

/**
 * Alquiler del lote según la ocupación pedida (#398). Un alquiler activo es el que está en estado
 * ACTIVO; como máximo uno por lote. Corre dentro de la transacción de updatedLote, con el lote
 * bloqueado: dos ediciones concurrentes se serializan y nunca dejan dos alquileres activos.
 * - ALQUILADO con el mismo inquilino: no hace nada. Con otro inquilino: finaliza el activo y crea
 *   uno nuevo (comportamiento existente de cambio de inquilino).
 * - NO_ALQUILADO: finaliza el activo; repetirlo no tiene efectos. Se permite aunque el lote esté
 *   No Disponible (la disponibilidad comercial y la ocupación son independientes).
 * - alquilerActivoEsperadoId (obligatorio, null si el formulario no vio ninguno) debe ser el activo
 *   vigente; si no, 409 sin tocar nada.
 * Con datos heredados de varios activos en el mismo lote responde 409 sin modificarlos (#315).
 */
async function sincronizarAlquiler(
  tx: Prisma.TransactionClient,
  loteId: number,
  ocupacion: OcupacionLote,
  inquilinoId: number | undefined,
  alquilerActivoEsperadoId: number | null,
): Promise<void> {
  const activos = await tx.alquiler.findMany({
    where: { loteId, estado: 'ACTIVO' },
    select: { id: true, inquilinoId: true },
    orderBy: { id: 'asc' },
  });

  // Datos heredados (#315): varios alquileres activos en el mismo lote. No hay regla para decidir
  // cuál es el correcto: no se elige ni se finaliza ninguno automáticamente. Se rechaza cambiar la
  // ocupación hasta conciliarlo; las ediciones que no tocan la ocupación siguen funcionando.
  if (activos.length > 1) {
    const error: any = new Error(
      'El lote tiene más de un alquiler activo (datos heredados). Hay que conciliarlo antes de cambiar la ocupación.',
    );
    error.statusCode = 409;
    throw error;
  }
  const actual = activos[0] ?? null;

  // El formulario informa qué alquiler activo vio (null: ninguno). Si ya no es el vigente, otra
  // operación cambió la ocupación: una finalización o un cambio de inquilino viejos no tocan un
  // alquiler posterior, y dos altas concurrentes no se convierten en un cambio de inquilino.
  if ((actual?.id ?? null) !== alquilerActivoEsperadoId) {
    const error: any = new Error('La ocupación del lote cambió desde que abriste el formulario. Revisá los datos y volvé a intentarlo.');
    error.statusCode = 409;
    throw error;
  }

  const vigente = ocupacion === 'ALQUILADO' && actual?.inquilinoId === inquilinoId ? actual : undefined;
  const aFinalizar = actual && actual !== vigente ? [actual.id] : [];
  if (aFinalizar.length > 0) {
    await tx.alquiler.updateMany({
      where: { id: { in: aFinalizar }, estado: 'ACTIVO' },
      data: { estado: 'FINALIZADO', fechaFin: new Date() },
    });
  }
  if (ocupacion === 'ALQUILADO' && !vigente) {
    await tx.alquiler.create({
      data: { loteId, inquilinoId: inquilinoId as number, estado: 'ACTIVO', fechaInicio: new Date() },
    });
  }
}

/** Reglas existentes para asignar una persona como inquilina: tiene que existir y estar OPERATIVO. */
function assertInquilinoAsignable(persona: { estadoOperativo: string } | null): void {
  if (!persona) {
    const error: any = new Error('Persona inquilino no encontrada');
    error.statusCode = 404;
    throw error;
  }
  if (persona.estadoOperativo !== 'OPERATIVO') {
    const error: any = new Error('No se puede asignar un inquilino inactivo');
    error.statusCode = 400;
    throw error;
  }
}

/**
 * Revalida la persona inquilina dentro de la transacción del lote (PR #426). La validación previa
 * puede quedar vieja: una baja lógica o un borrado definitivo pueden confirmar mientras la edición
 * espera el lote. FOR SHARE protege la fila hasta el commit:
 * - si la baja (eliminarPersona, FOR NO KEY UPDATE) o el borrado (FOR UPDATE) confirmaron antes, acá
 *   se ve la persona dada de baja (400) o inexistente (404) y no se crea el alquiler;
 * - si llegan después, esperan este commit y al revisar los alquileres activos ven el nuevo (409).
 * Orden de locks: lote → persona. La baja y el borrado de personas no bloquean lotes: sin ciclo.
 */
async function revalidarInquilino(tx: Prisma.TransactionClient, inquilinoId: number): Promise<void> {
  const [persona] = await tx.$queryRaw<Array<{ estadoOperativo: string }>>`
    SELECT "estadoOperativo"::text AS "estadoOperativo" FROM "Persona" WHERE "id" = ${inquilinoId} FOR SHARE`;
  assertInquilinoAsignable(persona ?? null);
}

// ===================
// Copropietarios (#427)
// ===================
// Mismo patrón que Venta.compradores (relación M:N implícita): el propietario principal sigue en
// Lote.propietarioId y los demás titulares en `copropietarios`. El principal nunca figura también
// como copropietario.

/** Campos de persona que el lote informa para el propietario y para cada copropietario. */
const PERSONA_DEL_LOTE_SELECT = {
  id: true, nombre: true, apellido: true, razonSocial: true, identificadorTipo: true, identificadorValor: true,
} as const;

const INCLUDE_COPROPIETARIOS = {
  copropietarios: { select: PERSONA_DEL_LOTE_SELECT, orderBy: { id: 'asc' } },
} satisfies Prisma.LoteInclude;

export const MENSAJE_PRINCIPAL_ES_COPROPIETARIO =
  'El propietario principal no puede figurar también como copropietario. Quitalo de los copropietarios en la misma actualización.';

function principalEsCopropietarioError(): Error {
  const error: any = new Error(MENSAJE_PRINCIPAL_ES_COPROPIETARIO);
  error.statusCode = 400;
  return error;
}

/**
 * Las personas que se asignan como copropietarias tienen que existir (404 con la primera que falta,
 * mismo criterio que los compradores de una venta). Corre dentro de la transacción y las toma FOR KEY
 * SHARE: un borrado definitivo de la persona (FOR UPDATE, borrarPersonaSinAsociaciones) que confirmó
 * antes se ve acá como inexistente; uno que llega después espera este commit y ve la copropiedad (409).
 * Orden de locks: lote → personas, igual que el inquilino (revalidarInquilino).
 */
async function bloquearCopropietarios(tx: Prisma.TransactionClient, ids: number[]): Promise<void> {
  if (ids.length === 0) return;
  const filas = await tx.$queryRaw<Array<{ id: number }>>`
    SELECT "id" FROM "Persona" WHERE "id" = ANY(${ids}::int[]) ORDER BY "id" FOR KEY SHARE`;
  const existentes = new Set(filas.map((f) => Number(f.id)));
  const faltante = ids.find((id) => !existentes.has(id));
  if (faltante !== undefined) {
    const error: any = new Error(`Copropietario no encontrado (personaId: ${faltante})`);
    error.statusCode = 404;
    throw error;
  }
}

/** Titularidad que vio el formulario al abrirse (PR #433). No se escribe. */
type TitularidadEsperada = { propietarioEsperadoId?: number; copropietarioIdsEsperados?: number[] };

/** Mismo conjunto de personas, sin importar el orden (los IDs ya vienen sin repetidos). */
const mismoConjunto = (a: number[], b: number[]) => {
  const ordenar = (ids: number[]) => [...ids].sort((x, y) => x - y).join(',');
  return ordenar(a) === ordenar(b);
};

/**
 * Control optimista de la titularidad (PR #433), mismo patrón que estadoEsperado/precioEsperado
 * (#396): el principal y los copropietarios que vio el formulario deben ser los vigentes, leídos con
 * el lote bloqueado. Si no, otra operación cambió la titularidad mientras tanto: 409 antes de escribir.
 * Sin esto, `set` reemplazaba el conjunto vigente por uno armado sobre datos viejos y una
 * copropiedad agregada por otro operador desaparecía en silencio.
 */
function assertTitularidadSinCambios(
  vigente: { propietarioId: number | undefined; copropietarioIds: number[] },
  esperado: TitularidadEsperada,
): void {
  const cambioPrincipal = esperado.propietarioEsperadoId !== undefined && esperado.propietarioEsperadoId !== vigente.propietarioId;
  const cambioCopropietarios = esperado.copropietarioIdsEsperados !== undefined
    && !mismoConjunto(esperado.copropietarioIdsEsperados, vigente.copropietarioIds);
  if (cambioPrincipal || cambioCopropietarios) {
    throw loteCambioError('otra operación modificó el propietario principal o los copropietarios');
  }
}

/**
 * Titularidad de una edición (#427, PR #433), con el lote ya bloqueado: todas las escrituras de
 * copropietarios pasan por updatedLote, así que dos ediciones del mismo lote se serializan acá.
 * - Primero, los valores esperados (si vienen; con un cambio de titularidad son obligatorios y eso
 *   ya se validó): si no coinciden con la titularidad vigente, 409 sin escribir nada.
 * - `copropietarioIds` ausente: no se tocan los existentes. Presente: reemplaza el conjunto completo
 *   (`set`, [] los quita a todos).
 * - El invariante se evalúa sobre el resultado: el principal final (el nuevo o el vigente) no puede
 *   estar entre los copropietarios finales (los nuevos o los vigentes). Si el nuevo principal era
 *   copropietario y la edición no informa los copropietarios, 400: no se reescribe en silencio un
 *   conjunto que el cliente no envió.
 */
async function prepararCopropietarios(
  tx: Prisma.TransactionClient,
  loteId: number,
  propietarioId: number | undefined,
  copropietarioIds: number[] | undefined,
  esperado: TitularidadEsperada,
): Promise<Prisma.LoteUpdateInput['copropietarios'] | undefined> {
  const hayEsperados = esperado.propietarioEsperadoId !== undefined || esperado.copropietarioIdsEsperados !== undefined;
  if (copropietarioIds === undefined && propietarioId === undefined && !hayEsperados) return undefined;

  const vigente = await tx.lote.findUnique({
    where: { id: loteId },
    select: { propietarioId: true, copropietarios: { select: { id: true } } },
  });
  const copropietariosVigentes = (vigente?.copropietarios ?? []).map((c) => c.id);
  assertTitularidadSinCambios({ propietarioId: vigente?.propietarioId, copropietarioIds: copropietariosVigentes }, esperado);

  const principalFinal = propietarioId ?? vigente?.propietarioId;
  const copropietariosFinales = copropietarioIds ?? copropietariosVigentes;
  if (principalFinal !== undefined && copropietariosFinales.includes(principalFinal)) {
    throw principalEsCopropietarioError();
  }

  if (copropietarioIds === undefined) return undefined;
  await bloquearCopropietarios(tx, copropietarioIds);
  return { set: copropietarioIds.map((id) => ({ id })) };
}

// Normaliza filtros de query (DTO) a enums Prisma
function buildWhereFromQueryDTO(query: any, role?: string) {
  const where: any = {};

  // Filtrar por estado (excluir ALQUILADO si viene en el filtro, ya que no es un estado válido)
  if (query?.estado) {
    const estado = Array.isArray(query.estado) ? query.estado : [query.estado];
    const estadosFiltrados = estado
      .map((e: string) => estadoLoteToPrisma(e))
      .filter((e: any) => e && e !== 'ALQUILADO'); // Excluir ALQUILADO
    if (estadosFiltrados.length > 0) {
      where.estado = estadosFiltrados.length === 1 ? estadosFiltrados[0] : { in: estadosFiltrados };
    }
  }

  // INMOBILIARIA no ve lotes NO_DISPONIBLE, ni siquiera si los pide con ?estado.
  if (role === 'INMOBILIARIA') {
    where.NOT = { estado: 'NO_DISPONIBLE' };
  }

  if (query?.subestado)   where.subestado   = subestadoLoteToPrisma(query.subestado);
  if (query?.tipo)        where.tipo        = tipoLoteToPrisma(query.tipo);
  // #427: el filtro por propietario encuentra el lote por su propietario principal o por un copropietario.
  const propietarioFiltro = Number(query?.propietarioId) || undefined;
  if (propietarioFiltro) {
    where.OR = [{ propietarioId: propietarioFiltro }, { copropietarios: { some: { id: propietarioFiltro } } }];
  }
  if (query?.ubicacionId)   where.ubicacionId   = Number(query.ubicacionId) || undefined;
  if (query?.partida)       where.partida       = { contains: query.partida };

  // TECNICO e INMOBILIARIA no ven la deuda: filtrar por ella les permitiría inferir quién es deudor
  // por el conjunto de resultados, aunque el DTO oculte el campo. Se rechaza en lugar de ignorarlo.
  if ((role === 'TECNICO' || role === 'INMOBILIARIA') && query?.deudor !== undefined) {
    const error: any = new Error(`El filtro deudor no está disponible para el rol ${role}`);
    error.statusCode = 400;
    throw error;
  }

  // El filtro "solo deudores" debe restringir el query a lotes que tengan deuda (deuda === true).
  // El campo en el modelo es `deuda` (Boolean?).
  if (query?.deudor === true || query?.deudor === 'true') {
    where.deuda = true;
  } else if (query?.deudor === false || query?.deudor === 'false') {
    where.deuda = false;
  }

  // Los técnicos ya no se limitan a EN_CONSTRUCCION; visibilidad controlada más abajo.
  return where;
}

// Filtrar por ocupación (aplicado después de obtener los lotes)
function filterByOcupacion(lotes: any[], ocupacion?: 'ALQUILADO' | 'NO_ALQUILADO') {
  if (!ocupacion) return lotes;
  
  return lotes.filter((lote) => {
    const tieneAlquilerActivo = lote.alquilerActivo != null;
    if (ocupacion === 'ALQUILADO') {
      return tieneAlquilerActivo;
    } else {
      return !tieneAlquilerActivo;
    }
  });
}
// ---------------------------------------

// inmobiliariaId: tenant del actor (req.user), para distinguir prioridades propias de ajenas.
/**
 * Alquiler activo que informan el listado, el detalle y la respuesta de la edición (#398, PR #426):
 * una sola regla de selección para los tres. Con datos heredados de varios activos (#315) se muestra
 * el de menor id, sin elegirlo ni conciliarlo: cambiar la ocupación sigue respondiendo 409 hasta
 * conciliarlos (sincronizarAlquiler).
 */
const INCLUDE_ALQUILER_ACTIVO = {
  alquileres: {
    where: { estado: 'ACTIVO' },
    include: {
      inquilino: {
        select: { id: true, nombre: true, apellido: true, razonSocial: true, identificadorTipo: true, identificadorValor: true },
      },
    },
    orderBy: { id: 'asc' },
    take: 1,
  },
} satisfies Prisma.LoteInclude;

type AlquilerActivoIncluido = { id: number; inquilinoId: number; fechaInicio: Date; inquilino: unknown };

/** Agrega alquilerActivo y ocupacion a un lote leído con INCLUDE_ALQUILER_ACTIVO. */
function conOcupacion<L extends { alquileres: AlquilerActivoIncluido[]; inquilino?: unknown; inquilinoId?: number | null }>(lote: L) {
  const alquilerActivo = lote.alquileres[0] ?? null;
  const ocupacion: OcupacionLote = alquilerActivo ? 'ALQUILADO' : 'NO_ALQUILADO';
  return {
    ...lote,
    alquilerActivo: alquilerActivo
      ? { id: alquilerActivo.id, inquilino: alquilerActivo.inquilino, fechaInicio: alquilerActivo.fechaInicio }
      : null,
    ocupacion,
    // Inquilino legacy por compatibilidad (se prefiere el del alquiler activo)
    inquilino: alquilerActivo?.inquilino || lote.inquilino || null,
    inquilinoId: alquilerActivo?.inquilinoId || lote.inquilinoId || null,
  };
}

const INCLUDE_PRIORIDAD_ACTIVA = {
  prioridad: {
    where: { estado: 'ACTIVA' },
    select: {
      id: true,
      inmobiliariaId: true,
      ownerType: true,
      inmobiliaria: {
        select: { id: true, nombre: true }
      }
    },
    take: 1,
  },
} satisfies Prisma.LoteInclude;

export async function getAllLotes(query: any = {}, role?: string, inmobiliariaId?: number | null) {
  const where = buildWhereFromQueryDTO(query, role);

  const lotes = await prisma.lote.findMany({
    where,
    orderBy: { id: 'asc' },
    include: {
      ubicacion: { select: { calle: true, numero: true} },
      propietario: { select: PERSONA_DEL_LOTE_SELECT },
      ...INCLUDE_COPROPIETARIOS,
      fraccion: { select: { numero: true } },
      inquilino: { select: { id: true, nombre: true, apellido: true, razonSocial: true, identificadorTipo: true, identificadorValor: true } },
      ...INCLUDE_ALQUILER_ACTIVO,
      promociones: {
        where: { activa: true },
        select: {
          id: true,
          precioPromocional: true,
          precioAnterior: true,
          inicio: true,
          fin: true,
          explicacion: true,
        },
        take: 1,
      },
      ...INCLUDE_PRIORIDAD_ACTIVA,
    },
  });

  // Enriquecer lotes con alquilerActivo y ocupacion
  const lotesEnriquecidos = lotes.map(conOcupacion);

  // Filtrar por ocupación si viene en query
  let lotesFiltrados = lotesEnriquecidos;
  if (query?.ocupacion === 'ALQUILADO' || query?.ocupacion === 'NO_ALQUILADO') {
    lotesFiltrados = filterByOcupacion(lotesEnriquecidos, query.ocupacion);
  }

  const lotesVisibles = role === 'TECNICO'
    ? lotesFiltrados.map((lote) => stripFieldsForTecnico(lote))
    : role === 'INMOBILIARIA'
      ? lotesFiltrados.map((lote) => stripFieldsForInmobiliaria(lote, inmobiliariaId))
      : lotesFiltrados;

  return { lotes: lotesVisibles, total: lotesFiltrados.length };
}



export async function getLoteById(id: number, role?: string, inmobiliariaId?: number | null) {
  const lote = await prisma.lote.findUnique({
    where: { id: id },
    include: {
      ubicacion: { select: { calle: true, numero: true } },
      propietario: { select: PERSONA_DEL_LOTE_SELECT },
      ...INCLUDE_COPROPIETARIOS,
      fraccion: { select: { numero: true } },
      inquilino: { select: { nombre: true, apellido: true, razonSocial: true, id: true, identificadorTipo: true, identificadorValor: true } },
      ...INCLUDE_ALQUILER_ACTIVO,
      ...INCLUDE_PRIORIDAD_ACTIVA,
      promociones: {
        where: { activa: true },
        select: {
          id: true,
          precioPromocional: true,
          precioAnterior: true,
          inicio: true,
          fin: true,
          explicacion: true,
        },
        take: 1,
      },
    },
  });
  // Para INMOBILIARIA un lote NO_DISPONIBLE responde igual que uno inexistente: no revela que existe.
  if (!lote || (role === 'INMOBILIARIA' && lote.estado === 'NO_DISPONIBLE')) {
    const e: any = new Error('Lote no encontrado'); e.statusCode = 404; throw e;
  }

  // Enriquecer con alquilerActivo y ocupacion
  const loteEnriquecido = conOcupacion(lote);

  if (role === 'TECNICO') {
    return stripFieldsForTecnico(loteEnriquecido);
  }
  if (role === 'INMOBILIARIA') {
    return stripFieldsForInmobiliaria(loteEnriquecido, inmobiliariaId);
  }
  return loteEnriquecido;
}


export const MENSAJE_ESTADO_INICIAL_LOTE =
  'Un lote nuevo solo puede crearse Disponible o No Disponible: Reservado, Vendido, En Promoción y Con Prioridad resultan de su operación (reserva, venta, promoción o prioridad).';

export async function createLote(data: any): Promise<Lote> {
  // La validación de Zod ya se aseguró de que los campos requeridos existan.
  // Mantenemos la lógica de negocio específica que no cubre Zod.

  // Alta habitual (decisión aprobada, R-01): solo Disponible o No Disponible. Un estado comercial
  // derivado sin su operación no se crea desde acá; la importación de datos históricos es otro
  // procedimiento (#315). Se valida antes de cualquier escritura.
  if (data.estado !== undefined) {
    const estadoInicial = estadoLoteToPrisma(data.estado);
    if (estadoInicial !== EstadoLotePrisma.DISPONIBLE && estadoInicial !== EstadoLotePrisma.NO_DISPONIBLE) {
      const error: any = new Error(MENSAJE_ESTADO_INICIAL_LOTE);
      error.statusCode = 400;
      throw error;
    }
  }

  // Regla: precio solo si es Lote Venta
  if (data.tipo === 'Lote Venta' && data.precio == null) {
    const error: any = new Error('El precio es obligatorio para "Lote Venta"');
    error.statusCode = 400;
    throw error;
  }
  if (data.tipo === 'Espacio Comun' && data.precio != null) {
    const error: any = new Error('El precio no aplica para "Espacio Comun"');
    error.statusCode = 400;
    throw error;
  }

  normalizeSuperficie(data);

  // Si el cliente no envía mapId, lo generamos automáticamente
  // a partir del número de lote y el número de fracción, por ejemplo: Lote16-3.
  // El número de lote es obligatorio y debe venir en el payload.
  let mapId = data.mapId;
  const numeroLote = data.numero ?? data.numeroLote;
  
  // Validar que el número de lote esté presente
  if (numeroLote == null) {
    const error: any = new Error('El número de lote es obligatorio');
    error.statusCode = 400;
    throw error;
  }
  
  // Obtener el número de fracción desde la base de datos
  const fraccion = await prisma.fraccion.findUnique({
    where: { id: data.fraccionId },
    select: { numero: true },
  });

  if (!fraccion) {
    const error: any = new Error('Fracción no encontrada');
    error.statusCode = 404;
    throw error;
  }

  const fraccionNumero = fraccion.numero;
  
  // Validar que no exista un lote con el mismo número en la misma fracción
  const loteExistente = await prisma.lote.findFirst({
    where: {
      numero: numeroLote,
      fraccionId: data.fraccionId,
    },
    select: { id: true, mapId: true },
  });

  if (loteExistente) {
    const error: any = new Error(`Ya existe un lote con el número ${numeroLote} en la fracción ${fraccionNumero}`);
    error.statusCode = 409; // Conflict
    throw error;
  }
  
  // Generar mapId usando el número de lote (obligatorio) y el número de fracción
  if (!mapId || (typeof mapId === 'string' && mapId.trim() === '')) {
    if (numeroLote != null && fraccionNumero != null) {
      mapId = `Lote${numeroLote}-${fraccionNumero}`;
    }
  }

  // Crear lote. `data` tiene la forma del schema de Zod.
  // Si se proporcionan calle y numeroCalle, crear la ubicación asociada.
  const ubicacionData = (data.calle && data.numeroCalle != null) ? {
    calle: data.calle as any, // El enum NombreCalle se valida en el backend
    numero: Number(data.numeroCalle),
  } : undefined;

  // Copropietarios (#427): el principal no se repite (también lo valida el schema) y las personas tienen
  // que existir. La comprobación y el alta van en la misma transacción (ver bloquearCopropietarios).
  const copropietarioIds: number[] = data.copropietarioIds ?? [];
  if (copropietarioIds.includes(data.propietarioId)) throw principalEsCopropietarioError();

  const alta = prisma.$transaction(async (tx) => {
    await bloquearCopropietarios(tx, copropietarioIds);
    return tx.lote.create({
      include: { propietario: { select: PERSONA_DEL_LOTE_SELECT }, ...INCLUDE_COPROPIETARIOS },
      data: {
        // Mapeo de DTO a Prisma
        tipo: tipoLoteToPrisma(data.tipo),
        estado: estadoLoteToPrisma(data.estado),
        subestado: subestadoLoteToPrisma(data.subestado),
  
        // Campos directos desde el DTO validado por Zod
        descripcion: data.descripcion,
        frente: data.frente,
        fondo: data.fondo,
        superficie: data.superficie,
        precio: data.precio,
        numPartido: data.numPartido,
        partida: data.partida,
        alquiler: data.alquiler,
        nombreEspacioComun: data.nombreEspacioComun,
        capacidad: data.capacidad,
        numero: numeroLote,
        mapId: mapId || null,
        // Un lote recién creado arranca sin deuda -> AL_DÍA (deuda = false)
        // Si no se especifica, establecer false por defecto para que muestre "AL DÍA" en lugar de "N/D"
        deuda: data.deuda !== undefined ? data.deuda : false,
  
        // Relaciones por ID
        fraccion: { connect: { id: data.fraccionId } },
        propietario: { connect: { id: data.propietarioId } },
        ...(copropietarioIds.length > 0 && { copropietarios: { connect: copropietarioIds.map((id) => ({ id })) } }),
        // Si se proporciona ubicacionId, conectar ubicación existente
        // Si se proporcionan calle y numeroCalle, crear nueva ubicación
        ...(data.ubicacionId && { ubicacion: { connect: { id: data.ubicacionId } } }),
        ...(ubicacionData && !data.ubicacionId && { ubicacion: { create: ubicacionData } }),
      },
    });
  });
  return alta.catch((e) => {
    throw esViolacionPartidaPorPartido(e) ? partidaRepetidaError() : e;
  });
}

export async function updatedLote(id: number, data: any, role?: string) {
  let payload = data;
  if (role === 'TECNICO') {
    const allowedFields = ['subestado', 'superficie', 'archivos'];
    // Bugs QA 7 y 8: un campo fuera de la whitelist se rechaza con 403 en lugar de descartarse en
    // silencio. Las claves que el schema no declara ya las descartó Zod (regla general de body).
    const noPermitidos = Object.keys(data || {}).filter((field) => !allowedFields.includes(field));
    if (noPermitidos.length > 0) {
      const e: any = new Error(
        `Como TECNICO, solo puedes modificar los campos: subestado, superficie y archivos (planos). Campos no permitidos: ${noPermitidos.join(', ')}`,
      );
      e.statusCode = 403;
      throw e;
    }
    const filtered: Record<string, any> = {};
    Object.keys(data || {}).forEach((field) => {
      if (allowedFields.includes(field)) {
        filtered[field] = data[field];
      }
    });

    if (Object.keys(filtered).length === 0) {
      const e: any = new Error('Como TECNICO, solo puedes modificar los campos: subestado, superficie y archivos (planos)');
      e.statusCode = 403;
      throw e;
    }
    payload = filtered;
  }

  normalizeSuperficie(payload);

  // Obtener estado actual del lote para validaciones
  const loteActual = await prisma.lote.findUnique({
    where: { id },
    select: { estado: true },
  });

  if (!loteActual) {
    const error: any = new Error('Lote no encontrado');
    error.statusCode = 404;
    throw error;
  }

  // Bug QA 24: un lote con una venta en curso (INICIADA o CON_BOLETO, operativa) no pasa a
  // No Disponible desde acá; la venta se cancela primero desde Ventas, con fecha y motivo.
  // Se valida antes de cualquier escritura (alquiler, ubicación, lote). No afecta otros cambios de
  // estado ni lotes cuya venta esté ESCRITURADO o CANCELADA.
  if (
    payload.estado &&
    estadoLoteToPrisma(payload.estado) === EstadoLotePrisma.NO_DISPONIBLE &&
    loteActual.estado !== EstadoLotePrisma.NO_DISPONIBLE
  ) {
    const ventaEnCurso = await prisma.venta.findFirst({
      where: {
        loteId: id,
        estado: { in: [EstadoVentaPrisma.INICIADA, EstadoVentaPrisma.CON_BOLETO] },
        estadoOperativo: 'OPERATIVO',
      },
      select: { id: true },
    });
    if (ventaEnCurso) throw ventaEnCursoError();
  }

  // La autorización para TECNICO ya fue manejada por el middleware y la lógica en getLoteById.
  // Aquí solo transformamos el DTO para la actualización.
  // estadoEsperado, precioEsperado y alquilerActivoEsperadoId (#396), propietarioEsperadoId y
  // copropietarioIdsEsperados (PR #433) no se escriben: son los valores que vio el formulario al
  // abrirse, para detectar que otra operación cambió el lote mientras tanto.
  const {
    estado, subestado, tipo, propietarioId, copropietarioIds, inquilinoId, ocupacion, ubicacionId, superficie, calle, numeroCalle,
    estadoEsperado, precioEsperado, alquilerActivoEsperadoId, propietarioEsperadoId, copropietarioIdsEsperados, ...rest
  } = payload;
  const dataToUpdate: Prisma.LoteUpdateInput = {};

  // #396/#398: un cambio comercial (estado, precio u ocupación) informa el valor que vio el
  // formulario. Omitirlo no equivale a "no había nada": sin él no se puede saber si otra operación
  // cambió el lote mientras tanto. null sí es un valor (sin precio, sin alquiler activo).
  // PR #433: la titularidad es el principal y los copropietarios juntos; cambiar cualquiera de los dos
  // exige informar ambos como los vio el formulario ([] = sin copropietarios).
  const cambiaTitularidad = propietarioId !== undefined || copropietarioIds !== undefined;
  const faltantes = [
    estado !== undefined && estadoEsperado === undefined ? 'estadoEsperado' : null,
    rest.precio !== undefined && precioEsperado === undefined ? 'precioEsperado' : null,
    ocupacion !== undefined && alquilerActivoEsperadoId === undefined ? 'alquilerActivoEsperadoId' : null,
    cambiaTitularidad && propietarioEsperadoId === undefined ? 'propietarioEsperadoId' : null,
    cambiaTitularidad && copropietarioIdsEsperados === undefined ? 'copropietarioIdsEsperados' : null,
  ].filter(Boolean);
  if (faltantes.length > 0) {
    const error: any = new Error(
      `Para cambiar el estado, el precio, la ocupación o la titularidad del lote indicá el valor que tenía al abrir el formulario (${faltantes.join(', ')}).`,
    );
    error.statusCode = 400;
    throw error;
  }

  // ===================
  // Validaciones de entrada de OCUPACIÓN (sin depender del estado del lote)
  // ===================
  if (ocupacion === 'ALQUILADO') {
    // Validación: si ocupacion=ALQUILADO, inquilinoId es requerido
    if (!inquilinoId || inquilinoId <= 0) {
      const error: any = new Error('Debes seleccionar un inquilino si la ocupación es Alquilado');
      error.statusCode = 400;
      throw error;
    }
    // Validación previa para fallar rápido; la que decide corre con el lote bloqueado (abajo).
    const personaInquilino = await prisma.persona.findUnique({
      where: { id: inquilinoId },
      select: { estadoOperativo: true },
    });
    assertInquilinoAsignable(personaInquilino);
  }

  // Procesar estado (la transición se valida con el lote bloqueado, más abajo)
  const estadoNuevo = estado ? estadoLoteToPrisma(estado) : undefined;
  if (estadoNuevo) dataToUpdate.estado = estadoNuevo;

  if (subestado) dataToUpdate.subestado = subestadoLoteToPrisma(subestado);
  if (tipo) dataToUpdate.tipo = tipoLoteToPrisma(tipo);
  if (propietarioId) dataToUpdate.propietario = { connect: { id: propietarioId } };

  // Ubicación: con calle y número se actualiza la existente o se crea (dentro de la transacción);
  // con solo ubicacionId se conecta una existente.
  const cambiaCalle = Boolean(calle) && numeroCalle !== undefined && numeroCalle !== null && numeroCalle > 0;
  if (!cambiaCalle && ubicacionId) {
    dataToUpdate.ubicacion = { connect: { id: ubicacionId } };
  }

  // Superficie: si se envía explícitamente, usarla
  if (superficie !== undefined) {
    dataToUpdate.superficie = superficie;
  }

  // Asignar el resto de los campos descriptivos (precio, descripción, deuda, partido, partida…)
  Object.assign(dataToUpdate, rest);

  try {
    const include = {
      ubicacion: { select: { calle: true, numero: true } },
      propietario: { select: PERSONA_DEL_LOTE_SELECT },
      // #427: la respuesta informa los copropietarios resultantes (el editor la usa como nuevo detalle).
      ...INCLUDE_COPROPIETARIOS,
      fraccion: { select: { numero: true } },
      inquilino: { select: { id: true, nombre: true, apellido: true, razonSocial: true, identificadorTipo: true, identificadorValor: true } },
      promociones: {
        where: { activa: true },
        select: {
          id: true,
          precioPromocional: true,
          precioAnterior: true,
          inicio: true,
          fin: true,
          explicacion: true,
        },
        take: 1,
      },
      // PR #426: la respuesta informa el alquiler activo resultante de esta transacción (se lee en el
      // mismo UPDATE, después de sincronizarAlquiler). Sin él, el editor reabierto sin recargar
      // informaba alquilerActivoEsperadoId: null y finalizar un alquiler existente daba 409.
      ...INCLUDE_ALQUILER_ACTIVO,
    } satisfies Prisma.LoteInclude;

    // #396 / #398: todo lo que depende del estado comercial del lote se decide y se escribe en una
    // transacción con el lote bloqueado (orden de locks: lote → alquiler/ubicación → operaciones
    // canceladas → lote; ver loteLock.ts). Las lecturas previas solo sirven para fallar rápido.
    return await prisma.$transaction(async (tx) => {
      const bloqueado = await bloquearLote(tx, id);
      if (!bloqueado) {
        const error: any = new Error('Lote no encontrado');
        error.statusCode = 404;
        throw error;
      }

      assertSinCambiosDesdeElFormulario(bloqueado, { estadoEsperado, precioEsperado });

      // #427 / PR #433: la titularidad esperada se compara con la vigente y principal y copropietarios
      // se validan contra el resultado, con el lote bloqueado y antes de cualquier escritura; el
      // reemplazo del conjunto va en el mismo UPDATE del lote.
      const copropietarios = await prepararCopropietarios(tx, id, propietarioId, copropietarioIds, {
        propietarioEsperadoId,
        copropietarioIdsEsperados,
      });
      if (copropietarios) dataToUpdate.copropietarios = copropietarios;

      if (estadoNuevo && estadoNuevo !== bloqueado.estado) {
        const rechazo = evaluarTransicionManualLote(bloqueado.estado, estadoNuevo, await operacionesVigentes(tx, id));
        if (rechazo) {
          const error: any = new Error(rechazo.message);
          error.statusCode = rechazo.statusCode;
          throw error;
        }
        // Habilitar un lote No Disponible: vuelve a En Promoción si tiene una promoción vigente; una
        // vencida se cierra acá (aunque el job no haya corrido) y el lote queda Disponible.
        if (estadoNuevo === EstadoLotePrisma.DISPONIBLE && bloqueado.estado === EstadoLotePrisma.NO_DISPONIBLE) {
          dataToUpdate.estado = await estadoAlHabilitarLote(tx, id);
        }
      }

      if (ocupacion !== undefined) {
        const estadoEfectivo = estadoNuevo ?? bloqueado.estado;
        if (ocupacion === 'ALQUILADO' && estadoEfectivo === EstadoLotePrisma.NO_DISPONIBLE) {
          const error: any = new Error('No se puede alquilar un lote en estado NO DISPONIBLE');
          error.statusCode = 400;
          throw error;
        }
        if (ocupacion === 'ALQUILADO') await revalidarInquilino(tx, inquilinoId);
        await sincronizarAlquiler(tx, id, ocupacion, inquilinoId, alquilerActivoEsperadoId);
      }

      if (cambiaCalle) {
        const actual = await tx.lote.findUnique({ where: { id }, select: { ubicacion: { select: { id: true } } } });
        if (actual?.ubicacion?.id) {
          await tx.ubicacion.update({ where: { id: actual.ubicacion.id }, data: { calle: calle as any, numero: numeroCalle } });
        } else {
          dataToUpdate.ubicacion = { create: { calle: calle as any, numero: numeroCalle } };
        }
      }

      // Pase a NO_DISPONIBLE (#356, bug QA 24): se revalida que no tenga una venta en curso operativa
      // y se cancelan las operaciones activas en la misma transacción que el cambio de estado.
      if (estadoNuevo === EstadoLotePrisma.NO_DISPONIBLE && bloqueado.estado !== EstadoLotePrisma.NO_DISPONIBLE) {
        const ventaEnCurso = await tx.venta.findFirst({
          where: {
            loteId: id,
            estado: { in: [EstadoVentaPrisma.INICIADA, EstadoVentaPrisma.CON_BOLETO] },
            estadoOperativo: 'OPERATIVO',
          },
          select: { id: true },
        });
        if (ventaEnCurso) throw ventaEnCursoError();
        await cancelActivesOnNoDisponible(id, tx);
      }

      return conOcupacion(await tx.lote.update({ where: { id }, data: dataToUpdate, include }));
    });
  } catch (e: any) {
    if (e.code === 'P2025') { // Código de error de Prisma para "registro no encontrado"
      const error = new Error('Lote no encontrado');
      (error as any).statusCode = 404;
      throw error;
    }
    if (esViolacionAlquilerActivoPorLote(e)) {
      const error = new Error('El lote ya tiene un alquiler activo. Revisá los datos y volvé a intentarlo.');
      (error as any).statusCode = 409;
      throw error;
    }
    if (esViolacionPartidaPorPartido(e)) throw partidaRepetidaError();
    throw e; // Re-lanzar otros errores (los 500 los registra el error middleware)
  }
}

// Índice único parcial candidato (T-10, migraciones-pendientes/20261210120100_alquiler_activo_unico_por_lote):
// un alquiler ACTIVO por lote. Prisma 6 no expresa índices parciales.
export const INDICE_ALQUILER_ACTIVO_POR_LOTE = 'Alquiler_loteId_activo_key';

function esViolacionAlquilerActivoPorLote(e: any): boolean {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== 'P2002') return false;
  const target = e.meta?.target;
  if (typeof target === 'string') return target === INDICE_ALQUILER_ACTIVO_POR_LOTE;
  return Array.isArray(target) && (target.includes(INDICE_ALQUILER_ACTIVO_POR_LOTE) || (target.length === 1 && target[0] === 'loteId'));
}

// Partida única dentro de su partido (#429): índice único (numPartido, partida).
export const MENSAJE_PARTIDA_REPETIDA = 'Ya existe otro lote con esa partida en el mismo partido.';

function esViolacionPartidaPorPartido(e: unknown): boolean {
  if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== 'P2002') return false;
  const target = e.meta?.target;
  if (typeof target === 'string') return target === 'Lote_numPartido_partida_key';
  return Array.isArray(target) && target.includes('partida');
}

function partidaRepetidaError(): Error {
  const error: any = new Error(MENSAJE_PARTIDA_REPETIDA);
  error.statusCode = 409;
  return error;
}

const ETIQUETA_ESTADO_LOTE: Partial<Record<EstadoLotePrisma, string>> = {
  DISPONIBLE: 'Disponible',
  RESERVADO: 'Reservado',
  VENDIDO: 'Vendido',
  NO_DISPONIBLE: 'No Disponible',
  ALQUILADO: 'Alquilado',
  EN_PROMOCION: 'En Promoción',
  CON_PRIORIDAD: 'Con Prioridad',
};

function loteCambioError(detalle: string): Error {
  const error: any = new Error(`El lote cambió desde que abriste el formulario (${detalle}). Revisá los datos y volvé a intentarlo.`);
  error.statusCode = 409;
  return error;
}

/**
 * Control optimista localizado (#396): si el formulario informa el estado o el precio que vio al
 * abrirse, deben coincidir con los vigentes (leídos con el lote bloqueado). Así un cambio comercial
 * intencional hecho sobre datos viejos no pisa una reserva, venta, promoción o edición posterior.
 */
function assertSinCambiosDesdeElFormulario(
  bloqueado: LoteBloqueado,
  esperado: { estadoEsperado?: string; precioEsperado?: number | null },
): void {
  if (esperado.estadoEsperado !== undefined && estadoLoteToPrisma(esperado.estadoEsperado as EstadoLoteDto) !== bloqueado.estado) {
    throw loteCambioError(`estado actual: ${ETIQUETA_ESTADO_LOTE[bloqueado.estado] ?? bloqueado.estado}`);
  }
  if (esperado.precioEsperado !== undefined) {
    const vigente = bloqueado.precio === null ? null : new Prisma.Decimal(bloqueado.precio);
    const igual = esperado.precioEsperado === null ? vigente === null : vigente !== null && vigente.equals(esperado.precioEsperado);
    if (!igual) throw loteCambioError(`precio actual: ${vigente === null ? 'sin precio' : vigente.toFixed(2)}`);
  }
}

/** Operaciones que condicionan un cambio manual de estado, leídas con el lote bloqueado. */
async function operacionesVigentes(tx: Prisma.TransactionClient, loteId: number): Promise<OperacionesVigentesLote> {
  const [ventas, reservas, prioridades, promociones] = await Promise.all([
    tx.venta.count({ where: whereVentaOcupaLote(loteId) }),
    tx.reserva.count({ where: whereReservaOcupaLote(loteId) }),
    tx.prioridad.count({ where: { loteId, estado: 'ACTIVA' } }),
    tx.promocion.count({ where: { loteId, activa: true } }),
  ]);
  return { ventaOcupa: ventas > 0, reservaOcupa: reservas > 0, prioridadActiva: prioridades > 0, promocionActiva: promociones > 0 };
}

function ventaEnCursoError(): Error {
  const error: any = new Error('El lote tiene una venta en curso; para retirarlo, cancelá primero la venta desde Ventas');
  error.statusCode = 409;
  return error;
}

export const MENSAJE_LOTE_CON_ASOCIACIONES =
  'No se puede eliminar el lote porque tiene operaciones o asociaciones registradas (ventas, reservas, prioridades, promociones, alquileres o archivos).';

function loteConAsociacionesError(): Error & { statusCode: number } {
  const error = new Error(MENSAJE_LOTE_CON_ASOCIACIONES) as Error & { statusCode: number };
  error.statusCode = 409;
  return error;
}

/**
 * Hard delete de un lote, solo si no destruye historia ni asociaciones.
 *
 * Bloquean (409, sin borrar nada) las ventas, reservas (y con ellas sus ofertas), prioridades,
 * promociones, alquileres y archivos del lote, en cualquier estado (incluidos los dados de baja):
 * son historia comercial o documentos. Borrar la metadata de un archivo dejaría además el objeto
 * huérfano en storage. La ubicación no bloquea: su FK es SET NULL y queda disponible para reasignarse.
 * Los copropietarios (#427) tampoco: son titulares del lote, igual que el principal, y su vínculo se
 * borra con el lote (FK CASCADE de la tabla implícita); las personas no se tocan.
 *
 * Atomicidad y carreras: el chequeo y el borrado corren en la misma transacción y el lote es lo único
 * que se borra. Si entre el chequeo y el DELETE aparece una asociación, la FK (RESTRICT) hace fallar
 * el DELETE en la base y se responde el mismo 409: nunca queda un borrado parcial ni una asociación
 * huérfana.
 */
export async function deleteLote(id: number, role?: string): Promise<DeleteLoteResponse> {
  if (role === 'TECNICO') {
    const e: any = new Error('Los técnicos no están autorizados para eliminar lotes');
    e.statusCode = 403;
    throw e;
  }

  try {
    await prisma.$transaction(async (tx) => {
      const lote = await tx.lote.findUnique({
        where: { id },
        select: {
          _count: {
            select: { Venta: true, reserva: true, prioridad: true, promociones: true, alquileres: true, archivos: true },
          },
        },
      });
      if (!lote) {
        const error = new Error('Lote no encontrado') as Error & { statusCode: number };
        error.statusCode = 404;
        throw error;
      }
      if (Object.values(lote._count).some((n) => n > 0)) {
        throw loteConAsociacionesError();
      }
      await tx.lote.delete({ where: { id } });
    });
  } catch (error) {
    // Asociación creada entre el chequeo y el DELETE: la rechaza la FK de la base.
    if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === 'P2003' || error.code === 'P2014')) {
      throw loteConAsociacionesError();
    }
    throw error;
  }
  return { message: 'Lote eliminado correctamente' };
}
