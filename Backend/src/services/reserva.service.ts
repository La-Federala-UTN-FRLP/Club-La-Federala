// src/services/reserva.service.ts
import prisma from '../config/prisma'; 
import { EstadoLote, EstadoReserva, EstadoPrioridad, OwnerPrioridad, EstadoOperativo, Moneda, Prisma } from '../generated/prisma';
import { assertInmobiliariaAsignable } from '../utils/inmobiliaria.utils';
import { assertLoteOperableFor, assertReservaUnicaVigente, whereReservaOcupaLote } from '../domain/loteState/loteState.rules';
import { liberarLoteDeOperacion } from './promocion.service';
import { bloquearLote } from './loteLock';
import { cancelPrioridadActivaOnReserva } from '../domain/loteState/loteState.effects';
import {
  canTransitionReserva,
  getAllowedReservaTransitions,
  getReservaStateForOfertaAction,
  isValidReservaOfertaAction,
  ReservaOfertaAction,
} from '../domain/reserva/reservaLifecycle.rules';

// Esto es un mapper de errores de Prisma a errores HTTP para no tenes que hacerlo en cada funcion
// -------------------------------------
// Índice único parcial candidato (T-10, migraciones-pendientes/20261210120000_reserva_vigente_unica_por_lote):
// una reserva vigente (whereReservaOcupaLote) por lote. Prisma 6 no expresa índices parciales.
export const INDICE_RESERVA_VIGENTE_POR_LOTE = 'Reserva_loteId_vigente_key';
export const MENSAJE_RESERVA_VIGENTE_EXISTENTE = 'Ya existe una reserva vigente para este lote';

function esViolacionReservaVigentePorLote(e: Prisma.PrismaClientKnownRequestError): boolean {
  const target = e.meta?.target;
  if (typeof target === 'string') return target === INDICE_RESERVA_VIGENTE_POR_LOTE;
  return Array.isArray(target) && (target.includes(INDICE_RESERVA_VIGENTE_POR_LOTE) || (target.length === 1 && target[0] === 'loteId'));
}

export function mapPrismaError(e: unknown) {
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
    if (e.code === 'P2002' && esViolacionReservaVigentePorLote(e)) {
      // Dos reservas vigentes para el mismo lote: la base deja pasar una sola.
      const err: any = new Error(MENSAJE_RESERVA_VIGENTE_EXISTENTE);
      err.status = 409;
      return err;
    }
    if (e.code === 'P2002') {
      // Verificar si es un error de unicidad de numero
      if (e.meta?.target && Array.isArray(e.meta.target) && e.meta.target.includes('numero')) {
        const err: any = new Error('Ya existe una reserva con este número');
        err.status = 409;
        return err;
      }
      // unique compuesta (clienteId + loteId + fechaReserva)
      const err: any = new Error('Ya existe una reserva para ese cliente, lote y fecha');
      err.status = 409; return err;
    }
    if (e.code === 'P2003') { // FK inválida
      const err: any = new Error('Alguna referencia (cliente/lote/inmobiliaria) no existe');
      err.status = 409; return err;
    }
    if (e.code === 'P2025') { // not found
      const err: any = new Error('La reserva no existe');
      err.status = 404; return err;
    }
  }
  return e;
}

type ReservaActor = { role: string; inmobiliariaId?: number | null };

function forbidReserva(message: string): Error {
  const err: any = new Error(message);
  err.status = 403;
  err.statusCode = 403;
  return err;
}

function requireReservaActor(user: ReservaActor | undefined): ReservaActor {
  const allowed =
    user?.role === 'ADMINISTRADOR' ||
    user?.role === 'GESTOR' ||
    user?.role === 'INMOBILIARIA';
  if (!user || !allowed) {
    throw forbidReserva('No tienes permisos para esta acción');
  }
  return user;
}

// Solo exige tenant cuando el rol es INMOBILIARIA.
// Llamadas sin user (p. ej. expireReservas → updateReserva) no entran en esta rama.
function requireInmobiliariaContext(user?: ReservaActor): number | undefined {
  if (user?.role !== 'INMOBILIARIA') {
    return undefined;
  }
  if (user.inmobiliariaId == null) {
    throw forbidReserva('El usuario INMOBILIARIA no tiene una inmobiliaria asociada');
  }
  return user.inmobiliariaId;
}

/**
 * Fin de una reserva (cancelada, rechazada, expirada), R-03.1: libera el lote solo si sigue
 * RESERVADO y no hay otra reserva vigente, así una reserva que termina no pisa una venta u otra
 * operación posterior. Vuelve a EN_PROMOCION solo si hay una promoción activa y vigente; si venció
 * o se quitó mientras tanto, a DISPONIBLE (liberarLoteDeOperacion). No usa loteEstadoAlCrear: nunca
 * restaura una promoción que ya no existe. Orden de locks: lote → reserva → promoción (el llamador
 * bloquea el lote antes de escribir la reserva).
 */
async function restoreLoteAfterReservaEnd(
  reserva: { id: number; loteId: number },
  tx: Prisma.TransactionClient,
): Promise<void> {
  await liberarLoteDeOperacion(tx, reserva.loteId, { tipo: 'reserva', id: reserva.id });
}

/** Otra transición confirmó antes sobre la misma reserva (o una venta la consumió). */
/**
 * R-02 / AI-063: una reserva consumida por una venta conserva las condiciones sobre las que se armó
 * esa venta. Seña (importe y moneda), cliente, fechas, estado y vínculos (lote, inmobiliaria, venta) no se modifican;
 * el número de reserva sí, porque es un identificador interno que no interviene en importes,
 * cliente ni venta. Las ofertas ya se rechazan en `createOfertaReserva`.
 */
const CAMPOS_PROTEGIDOS_RESERVA_CONSUMIDA = {
  sena: 'seña',
  monedaSena: 'moneda de la seña',
  clienteId: 'cliente',
  fechaReserva: 'fecha de reserva',
  fechaFinReserva: 'plazo de la reserva',
  // El estado ya se rechaza antes con 400 (D2.2); acá queda como defensa si la reserva se consumió
  // entre la validación y el lock.
  estado: 'estado',
} as const;

type CampoProtegidoReserva = keyof typeof CAMPOS_PROTEGIDOS_RESERVA_CONSUMIDA;

export const MENSAJE_RESERVA_CONSUMIDA_PROTEGIDA =
  'La reserva ya fue consumida por una venta: su seña, cliente, fechas y estado forman parte de esa venta y no se pueden modificar. No se hicieron cambios.';

type ValoresProtegidosReserva = {
  sena: Prisma.Decimal | null;
  monedaSena: Moneda;
  clienteId: number;
  fechaReserva: Date;
  fechaFinReserva: Date;
  estado: EstadoReserva;
};

function mismoValorProtegido(campo: CampoProtegidoReserva, actual: ValoresProtegidosReserva, nuevo: unknown): boolean {
  switch (campo) {
    case 'sena':
      if (nuevo == null || actual.sena == null) return nuevo == null && actual.sena == null;
      return new Prisma.Decimal(actual.sena).eq(new Prisma.Decimal(nuevo as number));
    case 'fechaReserva':
    case 'fechaFinReserva':
      return nuevo instanceof Date && nuevo.getTime() === actual[campo].getTime();
    default:
      return nuevo === actual[campo];
  }
}

/**
 * Si la reserva está consumida, rechaza con 409 todo cambio efectivo de un campo protegido y quita
 * del update los que se reenvían con el mismo valor (no son cambios). Distingue campo omitido
 * (ausente de `data`), reenviado sin cambios (se quita) y cambio efectivo (rechazo completo).
 */
function protegerReservaConsumida(
  actual: ValoresProtegidosReserva & { ventaId: number | null },
  data: Record<string, unknown>
): void {
  if (actual.ventaId == null) return;
  const campos = Object.keys(CAMPOS_PROTEGIDOS_RESERVA_CONSUMIDA) as CampoProtegidoReserva[];
  const presentes = campos.filter((campo) => data[campo] !== undefined);
  const modificados = presentes.filter((campo) => !mismoValorProtegido(campo, actual, data[campo]));
  if (modificados.length > 0) {
    const err: any = new Error(MENSAJE_RESERVA_CONSUMIDA_PROTEGIDA);
    err.status = 409;
    err.campos = modificados;
    throw err;
  }
  for (const campo of presentes) delete data[campo];
}

const SELECT_PROTECCION_RESERVA = {
  ventaId: true,
  sena: true,
  monedaSena: true,
  clienteId: true,
  fechaReserva: true,
  fechaFinReserva: true,
  estado: true,
} as const;

function reservaCambioError(): Error {
  const err: any = new Error('La reserva cambió mientras se procesaba la operación: otra operación la modificó. Volvé a intentarlo.');
  err.status = 409;
  return err;
}

export const MENSAJE_RESERVA_MONEDA_SIN_OFERTA =
  'Al cambiar la moneda de la reserva indicá también la oferta acordada en la nueva moneda: el número anterior no se convierte.';
export const MENSAJE_RESERVA_OFERTA_NO_EDITABLE =
  'La oferta inicial solo se modifica al rectificar la moneda de la reserva; las ofertas siguientes se registran como contraofertas.';
export const MENSAJE_RESERVA_MONEDA_CONSUMIDA =
  'La reserva ya fue consumida por una venta: su moneda forma parte de esa venta y no se modifica. No se hicieron cambios.';
export const MENSAJE_RESERVA_MONEDA_CON_SENA =
  'La reserva tiene una seña registrada: la moneda de la oferta ya no se modifica. No se hicieron cambios.';
export const MENSAJE_RESERVA_MONEDA_CON_NEGOCIACION =
  'La reserva ya tiene contraofertas, aceptación o rechazo registrados en su moneda: cambiarla reinterpretaría esos importes. No se hicieron cambios.';
export const MENSAJE_RESERVA_MONEDA_CAMBIO =
  'La moneda de la reserva cambió mientras se preparaba la operación. Actualizá la página y revisá los importes. No se hicieron cambios.';
export const MENSAJE_RESERVA_SENA_CAMBIO =
  'La seña de la reserva cambió mientras se editaba: otra operación modificó su importe o su moneda. Actualizá la página y revisá la seña. No se hicieron cambios.';
export const MENSAJE_RESERVA_SENA_SIN_MONEDA =
  'La seña de la reserva está en otra moneda que la reserva y el pedido no indica en cuál está el importe: indicá la moneda de la seña. No se hicieron cambios.';

const describirSena = (sena: Prisma.Decimal | null, moneda: Moneda) =>
  sena == null ? 'sin seña' : `${moneda} ${new Prisma.Decimal(sena).toFixed(2)}`;

/**
 * Control optimista de la seña (AI-080), mismo patrón que precioEsperado/estadoEsperado de lotes (#396):
 * la seña es el par importe + moneda, y el formulario informa el par que vio al abrirse
 * (`senaEsperada`, `monedaSenaEsperada`). Se compara con la reserva vigente, leída con el lote bloqueado:
 * si otra operación cambió el importe o la moneda, 409 sin escribir. Así editar solo el importe no
 * reenvía una moneda vieja que pise la de otra edición, y un importe nunca queda en una moneda distinta
 * de la que el usuario estaba viendo.
 * Sin `monedaSena` ni `monedaSenaEsperada`, un cambio del importe sigue el contrato anterior (AI-067): la
 * seña está en la moneda de la reserva, la reenviada en `moneda` o la vigente. Si está en otra, 409: el
 * importe no se reinterpreta en silencio (por ejemplo, desde una pantalla anterior a AI-080).
 * Solo actúa si el pedido todavía cambia la seña o su moneda (en una reserva consumida, reenviar el mismo
 * valor ya se descartó en `protegerReservaConsumida`).
 */
async function assertSenaSinCambios(
  tx: Prisma.TransactionClient,
  id: number,
  body: { sena?: number | null; monedaSena?: Moneda; moneda?: Moneda; senaEsperada?: number | null; monedaSenaEsperada?: Moneda },
  dataToUpdate: Record<string, unknown>,
): Promise<void> {
  if (dataToUpdate.sena === undefined && dataToUpdate.monedaSena === undefined) return;
  const vigente = await tx.reserva.findUniqueOrThrow({ where: { id }, select: { sena: true, monedaSena: true, moneda: true } });
  const conflicto = (mensaje: string) => {
    const err: any = new Error(mensaje);
    err.status = 409;
    return err;
  };
  if (body.senaEsperada !== undefined) {
    const igual = body.senaEsperada === null
      ? vigente.sena === null
      : vigente.sena !== null && new Prisma.Decimal(vigente.sena).eq(body.senaEsperada);
    if (!igual) throw conflicto(`${MENSAJE_RESERVA_SENA_CAMBIO} Seña actual: ${describirSena(vigente.sena, vigente.monedaSena)}.`);
  }
  if (body.monedaSenaEsperada !== undefined && body.monedaSenaEsperada !== vigente.monedaSena) {
    throw conflicto(`${MENSAJE_RESERVA_SENA_CAMBIO} Seña actual: ${describirSena(vigente.sena, vigente.monedaSena)}.`);
  }
  const sinMonedaIndicada = body.monedaSena === undefined && body.monedaSenaEsperada === undefined;
  const importeNuevo = dataToUpdate.sena == null ? null : new Prisma.Decimal(dataToUpdate.sena as number);
  if (importeNuevo?.gt(0) && sinMonedaIndicada && vigente.monedaSena !== (body.moneda ?? vigente.moneda)) {
    throw conflicto(MENSAJE_RESERVA_SENA_SIN_MONEDA);
  }
}

/**
 * Rectificación de la moneda de una reserva (AI-067, B2). Se llama dentro de la transacción, con el lote
 * bloqueado: es el lock que toman las ofertas, las transiciones, la edición de la seña y la venta que
 * consume la reserva, así que se serializa con todas ellas y decide sobre la reserva vigente.
 * Solo se rectifica una reserva no consumida, operativa, sin seña (ya hay un compromiso registrado) y sin
 * negociación: con la oferta inicial como único registro de ofertas. Con contraofertas, aceptación o
 * rechazo, esos importes quedaron en la moneda anterior (OfertaReserva no guarda moneda) y cambiarla los
 * reinterpretaría en silencio. Cambiar la moneda exige la oferta acordada en la nueva moneda, que
 * reemplaza la oferta inicial, la actual y el registro "Oferta Inicial" en la misma transacción.
 * Reenviar la moneda vigente no rectifica nada: funciona como la moneda esperada de la edición. Si otra
 * operación la rectificó antes, 409 sin escribir.
 * No toca la moneda de la seña (AI-080): es independiente y solo cambia si `monedaSena` viene en el body.
 * La seña tiene su propio control (`assertSenaSinCambios`).
 */
async function aplicarRectificacionMoneda(
  tx: Prisma.TransactionClient,
  id: number,
  monedaLeida: Moneda,
  body: { moneda?: Moneda; ofertaInicial?: number },
  dataToUpdate: Record<string, unknown>,
): Promise<void> {
  if (body.moneda === undefined) return;
  const vigente = await tx.reserva.findUniqueOrThrow({
    where: { id },
    select: { ventaId: true, sena: true, moneda: true, estadoOperativo: true },
  });
  const conflicto = (mensaje: string) => {
    const err: any = new Error(mensaje);
    err.status = 409;
    return err;
  };
  if (vigente.moneda !== monedaLeida) throw conflicto(MENSAJE_RESERVA_MONEDA_CAMBIO);
  if (body.moneda === monedaLeida) return;
  if (vigente.ventaId != null) throw conflicto(MENSAJE_RESERVA_MONEDA_CONSUMIDA);
  if (vigente.estadoOperativo === EstadoOperativo.ELIMINADO) throw conflicto('La reserva está eliminada. No se hicieron cambios.');
  if (vigente.sena != null && new Prisma.Decimal(vigente.sena).gt(0)) throw conflicto(MENSAJE_RESERVA_MONEDA_CON_SENA);
  if ((await tx.ofertaReserva.count({ where: { reservaId: id } })) > 1) throw conflicto(MENSAJE_RESERVA_MONEDA_CON_NEGOCIACION);

  dataToUpdate.moneda = body.moneda;
  dataToUpdate.ofertaInicial = body.ofertaInicial;
  dataToUpdate.ofertaActual = body.ofertaInicial;
  await tx.ofertaReserva.updateMany({ where: { reservaId: id }, data: { monto: body.ofertaInicial } });
}

/**
 * Reactivación (CANCELADA/RECHAZADA/EXPIRADA → ACTIVA), dentro de la transacción y con el lote ya
 * bloqueado: revalida sobre el estado vigente lo que updateReserva comprobó antes de abrirla y marca
 * el lote RESERVADO solo si sigue DISPONIBLE o EN_PROMOCION. Una reserva antigua no recupera un lote
 * vendido, reservado o con prioridad después de la validación previa.
 */
async function ocuparLoteAlReactivar(tx: Prisma.TransactionClient, reserva: { id: number; loteId: number }): Promise<void> {
  if ((await tx.reserva.count({ where: whereReservaOcupaLote(reserva.loteId, reserva.id) })) > 0) {
    const err: any = new Error('No se puede reactivar la reserva porque el lote ya tiene otra reserva vigente');
    err.status = 409;
    throw err;
  }
  if ((await tx.prioridad.count({ where: { loteId: reserva.loteId, estado: EstadoPrioridad.ACTIVA } })) > 0) {
    const err: any = new Error('No se puede reactivar la reserva porque el lote tiene una prioridad activa');
    err.status = 409;
    throw err;
  }
  const { count } = await tx.lote.updateMany({
    where: { id: reserva.loteId, estado: { in: [EstadoLote.DISPONIBLE, EstadoLote.EN_PROMOCION] } },
    data: { estado: EstadoLote.RESERVADO },
  });
  if (count !== 1) {
    const err: any = new Error('No se puede reactivar la reserva: el lote ya no está disponible (otra operación lo modificó)');
    err.status = 409;
    throw err;
  }
}

function assertReservaOwnership(
  user: ReservaActor | undefined,
  reserva: { inmobiliariaId?: number | null },
  message = 'No tienes permiso para operar esta reserva',
): void {
  if (user?.role !== 'INMOBILIARIA') {
    return;
  }
  const tenantId = requireInmobiliariaContext(user);
  if (reserva.inmobiliariaId !== tenantId) {
    throw forbidReserva(message);
  }
}

// Filtros aceptados por el listado (el controller arma este objeto desde la query)
export type ReservasListQuery = {
  estadoOperativo?: EstadoOperativo;
  estado?: EstadoReserva;
  loteId?: number;
};

// ==============================
// Obtener todas las reservas
// Retorna el listado junto con el total.
// Si el usuario es INMOBILIARIA, solo devuelve las reservas de su inmobiliaria.
// ==============================
export async function getAllReservas(
  query?: ReservasListQuery,
  user?: { role: string; inmobiliariaId?: number | null }
): Promise<{ reservas: any[]; total: number }> {
  const whereClause: Prisma.ReservaWhereInput = {};

  // 1. Tenant: la query nunca define inmobiliariaId
  if (user?.role === 'INMOBILIARIA') {
    whereClause.inmobiliariaId = requireInmobiliariaContext(user);
  }

  // 2. Filtro estadoOperativo: default OPERATIVO si no viene
  whereClause.estadoOperativo = query?.estadoOperativo || 'OPERATIVO';

  // 3. Lote
  if (query?.loteId !== undefined) {
    whereClause.loteId = query.loteId;
  }

  // 4. Estado comercial
  if (query?.estado !== undefined) {
    whereClause.estado = query.estado;
  }
  
  const reservas = await prisma.reserva.findMany({
    where: whereClause,
    orderBy: { fechaReserva: 'desc' },
    include: {
          cliente: {
            select: { id: true, nombre: true, apellido: true, razonSocial: true }, // lo que muestra la tabla
          },
          inmobiliaria: {
            select: { id: true, nombre: true }, // nombre visible
          },
      lote: { select: { id: true, precio: true, mapId: true, numero: true, fraccion: { select: { numero: true } } } },
        },
  });
  return { reservas, total: reservas.length };
}

// ==============================
// Obtener una reserva por ID
// Valida permisos: INMOBILIARIA solo puede ver sus propias reservas.
// ==============================
export async function getReservaById(id: number, user?: { role: string; inmobiliariaId?: number | null }): Promise<any> {
  const row = await prisma.reserva.findUnique({ 
    where: { id },
    include: {
      cliente: {
        select: { id: true, nombre: true, apellido: true, razonSocial: true },
      },
      inmobiliaria: {
        select: { id: true, nombre: true },
      },
      lote: { select: { id: true, precio: true, mapId: true, numero: true, fraccion: { select: { numero: true } } } },
    },
  });
  if (!row) {
    const err: any = new Error('La reserva no existe');
    err.status = 404;
    throw err;
  }
  
  // Validar permisos: INMOBILIARIA solo puede ver sus propias reservas
  if (user?.role === 'INMOBILIARIA') {
    assertReservaOwnership(user, row, 'No puedes ver esta reserva');
  } else if (user?.role !== 'ADMINISTRADOR' && user?.role !== 'GESTOR') {
    // Cualquier otro rol que no sea Admin/Gestor/Inmobiliaria queda bloqueado
    const err: any = new Error('No tienes permisos para ver esta reserva');
    err.status = 403;
    throw err;
  }
  
  return row; // devolvemos el registro con relaciones incluidas
}


export async function getReservaByImmobiliariaId(id: number, user: ReservaActor | undefined): Promise<any> {
  const actor = requireReservaActor(user);
  if (actor.role === 'INMOBILIARIA') {
    const tenantId = requireInmobiliariaContext(actor);
    if (id !== tenantId) {
      throw forbidReserva('No tienes permiso para ver las reservas de esta inmobiliaria');
    }
  }
  return prisma.reserva.findMany({ where: { inmobiliariaId: id } });
}

// ==============================
// Crear reserva
// ==============================
export async function createReserva(
  body: {
    fechaReserva: string;           // ISO (lo transformo a Date)
    loteId: number;
    clienteId: number;
    inmobiliariaId?: number | null;
    sena?: number;                  // Zod ya garantiza >= 0 si viene
    numero: string;                 // Número de reserva (obligatorio y único)
    fechaFinReserva: string;     // Fecha de fin de la reserva
    ofertaInicial: number;       // Oferta inicial (obligatoria)
    moneda?: Moneda;             // AI-067: moneda pactada (USD por defecto)
    monedaSena?: Moneda;         // AI-080: moneda de la seña (por defecto, la de la reserva)
  },
  user?: { role: string; inmobiliariaId?: number | null }
): Promise<any> {
  try {
    const lote = await prisma.lote.findUnique({ where: { id: body.loteId } });
    // Para INMOBILIARIA un lote NO_DISPONIBLE responde igual que uno inexistente: no revela que existe.
    if (!lote || (user?.role === 'INMOBILIARIA' && lote.estado === EstadoLote.NO_DISPONIBLE)) {
      const err: any = new Error("Lote no encontrado.");
      err.status = 404;
      throw err;
    }
    // Validar que el lote esté operativo (bloquea NO_DISPONIBLE)
    assertLoteOperableFor('crear reserva', lote.estado);

    // Permitir reservar si el lote está DISPONIBLE, EN_PROMOCION o CON_PRIORIDAD
    if (lote.estado !== EstadoLote.DISPONIBLE && lote.estado !== EstadoLote.EN_PROMOCION && lote.estado !== EstadoLote.CON_PRIORIDAD) {
      // Mismo status que assertLoteOperableFor: el lote existe pero no admite la operación.
      const err: any = new Error("El lote no está disponible para reservar.");
      err.status = 400;
      throw err;
    }

    // Validar unicidad: solo puede haber 1 reserva vigente (ACTIVA o ACEPTADA) por lote
    await assertReservaUnicaVigente(body.loteId);

    // Si el lote está CON_PRIORIDAD, validar exclusividad de la prioridad
    if (lote.estado === EstadoLote.CON_PRIORIDAD) {
      const prioridadActiva = await prisma.prioridad.findFirst({
        where: {
          loteId: body.loteId,
          estado: EstadoPrioridad.ACTIVA,
        },
        include: {
          inmobiliaria: {
            select: {
              id: true,
              nombre: true,
            },
          },
        },
      });

      if (!prioridadActiva) {
        const err: any = new Error('Lote marcado Con Prioridad pero no hay prioridad activa');
        err.status = 409;
        throw err;
      }

      // Validar exclusividad según ownerType de la prioridad
      if (prioridadActiva.ownerType === OwnerPrioridad.CCLF) {
        // Solo ADMINISTRADOR/GESTOR pueden reservar lotes con prioridad CCLF
        if (user?.role !== 'ADMINISTRADOR' && user?.role !== 'GESTOR') {
          const err: any = new Error('Solo administradores y gestores pueden reservar lotes con prioridad CCLF');
          err.status = 403;
          throw err;
        }
      } else if (prioridadActiva.ownerType === OwnerPrioridad.INMOBILIARIA) {
        // Validar que la inmobiliaria de la reserva coincida con la dueña de la prioridad
        let targetInmoId: number | null = null;
        if (user?.role === 'INMOBILIARIA') {
           if (!user.inmobiliariaId) {
             const err: any = new Error('El usuario INMOBILIARIA no tiene una inmobiliaria asociada');
             err.status = 403;
             throw err;
           }
           targetInmoId = user.inmobiliariaId;
        } else if (user?.role === 'ADMINISTRADOR' || user?.role === 'GESTOR') {
           // Si es admin, validamos contra la inmobiliaria que viene en el body
           targetInmoId = body.inmobiliariaId || null;
        } else {
             const err: any = new Error('Solo la inmobiliaria dueña de la prioridad o Administradores pueden reservar este lote');
             err.status = 403;
             throw err;
        }

        if (!targetInmoId || Number(prioridadActiva.inmobiliariaId) !== Number(targetInmoId)) {
             const nombreInmo = prioridadActiva.inmobiliaria?.nombre || 'Inmobiliaria';
             const err: any = new Error(`Esta reserva solo puede ser creada para la inmobiliaria "${nombreInmo}" que posee la prioridad.`);
             err.status = 403;
             throw err;
        }
      }
    }

    // Validar que el cliente exista y esté ACTIVA (soft delete)
    const clienteExists = await prisma.persona.findUnique({
      where: { id: body.clienteId },
    });
    if (!clienteExists) {
      const err: any = new Error('Cliente no encontrado');
      err.status = 404;
      throw err;
    }
    if (clienteExists.estadoOperativo !== 'OPERATIVO') {
      const err: any = new Error('No se puede crear una reserva con un cliente inactivo');
      err.status = 400;
      throw err;
    }

    // Si el usuario es INMOBILIARIA, usar siempre su inmobiliariaId
    let inmobiliariaIdFinal = body.inmobiliariaId ?? null;
    if (user?.role === 'INMOBILIARIA') {
      if (!user.inmobiliariaId) {
        const err: any = new Error("El usuario INMOBILIARIA no tiene una inmobiliaria asociada.");
        err.status = 403;
        throw err;
      }
      inmobiliariaIdFinal = user.inmobiliariaId;
    } else {
      // D1: la inmobiliaria elegida por staff debe estar OPERATIVO (el tenant ya lo garantiza authenticate)
      await assertInmobiliariaAsignable(inmobiliariaIdFinal);
    }

    // Estado del lote al crear la reserva (registro histórico). Al finalizar, el lote no se restaura
    // desde este valor sino según la promoción vigente en ese momento (liberarLoteDeOperacion, #393).
    const estadoOriginalLote = lote.estado;

    const moneda = body.moneda ?? Moneda.USD;

    const result = await prisma.$transaction(async (tx) => {
        // 1. Marcar el lote RESERVADO solo si sigue en el estado validado (bug QA 18).
        // Es la barrera contra dos altas concurrentes sobre el mismo lote: el segundo UPDATE espera
        // el lock de la fila, ve el lote ya RESERVADO, afecta 0 filas y la transacción se revierte
        // con 409 sin crear reserva ni oferta. Mismo patrón que createPrioridad.
        const { count } = await tx.lote.updateMany({
          where: { id: body.loteId, estado: estadoOriginalLote },
          data: { estado: EstadoLote.RESERVADO },
        });
        if (count !== 1) {
          const err: any = new Error('El lote ya no está disponible para reservar: otra operación lo modificó. Volvé a intentarlo.');
          err.status = 409;
          throw err;
        }

        // 2. Crear Reserva
        const reserva = await tx.reserva.create({
          data: {
            fechaReserva: new Date(body.fechaReserva),
            loteId: body.loteId,
            clienteId: body.clienteId,
            inmobiliariaId: inmobiliariaIdFinal,
            ...(body.sena !== undefined ? { sena: body.sena } : {}),
            ofertaInicial: body.ofertaInicial,
            ofertaActual: body.ofertaInicial, // Inicialmente igual a la inicial
            // AI-067: oferta y contraofertas quedan en esta moneda. No se compara con el precio del
            // lote (USD) ni se convierte. La seña tiene la suya (AI-080).
            moneda,
            monedaSena: body.monedaSena ?? moneda,
            estado: EstadoReserva.ACTIVA, // Siempre nace activa salvo logica especial, pero simplifiquemos
            numero: body.numero,
            fechaFinReserva: new Date(body.fechaFinReserva),
            loteEstadoAlCrear: estadoOriginalLote,
            estadoOperativo: 'OPERATIVO'
          },
          include: {
            inmobiliaria: { select: { nombre: true, id: true } },
            cliente: { select: { id: true, nombre: true, apellido: true, razonSocial: true } }
          }
        });

        // 3. Crear Oferta Inicial (Primer registro histórico)
        let nombreEfector = "La Federala";
        let efectorId = null;
        let ownerType: OwnerPrioridad = OwnerPrioridad.CCLF; // Default admin

        if (reserva.inmobiliariaId) {
            nombreEfector = reserva.inmobiliaria?.nombre || "Inmobiliaria";
            efectorId = reserva.inmobiliariaId;
            ownerType = OwnerPrioridad.INMOBILIARIA;
        }

        await tx.ofertaReserva.create({
            data: {
                reservaId: reserva.id,
                monto: body.ofertaInicial,
                motivo: "Oferta Inicial",
                createdAt: new Date(),
                nombreEfector,
                efectorId,
                ownerType, // Usamos el enum correcto
            }
        });

        // 4. La reserva consume la prioridad: se finaliza en la misma transacción, así una falla
        // no deja la reserva creada con la prioridad activa.
        if (estadoOriginalLote === EstadoLote.CON_PRIORIDAD) {
          await cancelPrioridadActivaOnReserva(body.loteId, tx);
        }

        return reserva;
    });

    return result;
  } catch (e) {
    throw mapPrismaError(e);
  }
}

// ==============================
// Actualizar reserva (parcial)
// ==============================
export async function updateReserva(
  id: number,
  body: Partial<{
    fechaReserva: string;
    loteId: number;
    estado: EstadoReserva;
    clienteId: number;
    inmobiliariaId: number | null;
    sena: number;
    numero: string;
    fechaFinReserva: string;
    moneda: Moneda;
    monedaSena: Moneda;
    // AI-080: la seña que vio el formulario al abrirse; no se escriben (ver `assertSenaSinCambios`).
    senaEsperada: number | null;
    monedaSenaEsperada: Moneda;
    ofertaInicial: number;
  }>,
  user?: { role: string; inmobiliariaId?: number | null }
): Promise<any> {
  try {
    // Obtener reserva actual para validaciones
    const reservaActual = await prisma.reserva.findUnique({
      where: { id },
      select: { inmobiliariaId: true, loteId: true, loteEstadoAlCrear: true, moneda: true, ...SELECT_PROTECCION_RESERVA }
    });

    if (!reservaActual) {
      const err: any = new Error('La reserva no existe');
      err.status = 404;
      throw err;
    }

    // AI-067: la oferta inicial solo cambia junto con una rectificación de moneda, que la exige.
    const rectificaMoneda = body.moneda !== undefined && body.moneda !== reservaActual.moneda;
    if (body.ofertaInicial !== undefined && !rectificaMoneda) {
      const err: any = new Error(MENSAJE_RESERVA_OFERTA_NO_EDITABLE);
      err.status = 400;
      throw err;
    }
    if (rectificaMoneda && body.ofertaInicial === undefined) {
      const err: any = new Error(MENSAJE_RESERVA_MONEDA_SIN_OFERTA);
      err.status = 400;
      throw err;
    }

    // BLOQUEO CRÍTICO (D2.2): una reserva consumida por una venta no cambia de estado (400). Reenviar
    // el estado vigente no es un cambio y se ignora (AI-063). Seña, cliente y fechas se deciden abajo,
    // con el lote bloqueado.
    if (reservaActual.ventaId != null && body.estado !== undefined) {
      if (body.estado !== reservaActual.estado) {
        const err: any = new Error('Esta reserva ya fue consumida por una venta y no se puede modificar su estado');
        err.status = 400;
        throw err;
      }
      const { estado: _estadoSinCambio, ...resto } = body;
      body = resto;
    }

    // VALIDACIÓN DE TRANSICIONES DE ESTADO
    if (body.estado !== undefined && body.estado !== reservaActual.estado) {
      const estadoActual = reservaActual.estado;
      const nuevoEstado = body.estado;

      if (!canTransitionReserva(estadoActual, nuevoEstado)) {
        const permitidas = getAllowedReservaTransitions(estadoActual);
        const err: any = new Error(
          `No se puede cambiar el estado de ${estadoActual} a ${nuevoEstado}. Transiciones permitidas: ${permitidas.join(', ') || 'ninguna (solo via negociaciones)'}`
        );
        err.status = 400;
        throw err;
      }

      // Si está reactivando a ACTIVA, validar estado del lote
      if (
        nuevoEstado === EstadoReserva.ACTIVA &&
        (estadoActual === EstadoReserva.CANCELADA ||
          estadoActual === EstadoReserva.RECHAZADA ||
          estadoActual === EstadoReserva.EXPIRADA)
      ) {
        const lote = await prisma.lote.findUnique({
          where: { id: reservaActual.loteId },
          select: { estado: true }
        });
        
        if (!lote) {
          const err: any = new Error('No se encontró el lote asociado a la reserva');
          err.status = 404;
          throw err;
        }
        
        const estadosPermitidos = [EstadoLote.DISPONIBLE, EstadoLote.EN_PROMOCION];
        if (!estadosPermitidos.includes(lote.estado as any)) {
          const err: any = new Error(
            `No se puede reactivar la reserva. El lote debe estar en estado DISPONIBLE o EN PROMOCIÓN (actualmente: ${lote.estado})`
          );
          err.status = 400;
          throw err;
        }
      }
    }

    // Validar reactivación: desde CANCELADA o RECHAZADA solo se puede volver a ACTIVA
    if (body.estado !== undefined && (reservaActual.estado === EstadoReserva.CANCELADA || reservaActual.estado === EstadoReserva.RECHAZADA)) {
      // Solo permitir cambio a ACTIVA
      if (body.estado !== EstadoReserva.ACTIVA) {
        const err: any = new Error('Desde CANCELADA o RECHAZADA solo se puede volver a ACTIVA');
        err.status = 400;
        throw err;
      }

      // Validar que no exista otra reserva vigente en el lote (las consumidas por una venta no cuentan)
      const otraReservaVigente = await prisma.reserva.findFirst({
        where: whereReservaOcupaLote(reservaActual.loteId, id),
      });

      if (otraReservaVigente) {
        const err: any = new Error('No se puede reactivar la reserva porque el lote ya tiene otra reserva vigente');
        err.status = 409;
        throw err;
      }

      // Validar que no exista prioridad activa en el lote
      const prioridadActiva = await prisma.prioridad.findFirst({
        where: {
          loteId: reservaActual.loteId,
          estado: EstadoPrioridad.ACTIVA,
        },
      });

      if (prioridadActiva) {
        const err: any = new Error('No se puede reactivar la reserva porque el lote tiene una prioridad activa');
        err.status = 409;
        throw err;
      }
    }

    // Validar permisos y restricciones para INMOBILIARIA
    if (user?.role === 'INMOBILIARIA') {
      assertReservaOwnership(user, reservaActual, 'No puedes modificar esta reserva');

      // Validar cambio de estado: solo puede cambiar a CANCELADA y solo si está ACTIVA
      if (body.estado !== undefined) {
        if (reservaActual.estado === EstadoReserva.CANCELADA) {
          const err: any = new Error('No se puede cambiar el estado de una reserva cancelada');
          err.status = 400;
          throw err;
        }
        // INMOBILIARIA solo puede cancelar si la reserva está ACTIVA (no ACEPTADA)
        if (reservaActual.estado !== EstadoReserva.ACTIVA) {
          const err: any = new Error('Solo puedes cancelar una reserva que está ACTIVA. Las reservas ACEPTADAS solo pueden ser gestionadas por Administradores o Gestores');
          err.status = 403;
          throw err;
        }
        if (body.estado !== EstadoReserva.CANCELADA) {
          const err: any = new Error('Solo se puede cambiar el estado a "Cancelada"');
          err.status = 400;
          throw err;
        }
      }

      // Filtrar campos permitidos para INMOBILIARIA (similar a TECNICO en updatedLote)
      const allowedFields = [
        'fechaReserva', 'clienteId', 'sena', 'monedaSena', 'senaEsperada', 'monedaSenaEsperada', 'estado', 'fechaFinReserva', 'moneda', 'ofertaInicial',
      ];
      const filtered: Record<string, any> = {};
      Object.keys(body || {}).forEach((field) => {
        if (allowedFields.includes(field)) {
          filtered[field] = body[field as keyof typeof body];
        }
      });
      body = filtered as typeof body;
    }

    // Impedir cambiar loteId para evitar restaurar lote equivocado
    if (body.loteId !== undefined && body.loteId !== reservaActual.loteId) {
      const err: any = new Error('No se puede cambiar el loteId de una reserva');
      err.status = 400;
      throw err;
    }

    // Impedir cambiar inmobiliariaId una vez creada la reserva
    if (body.inmobiliariaId !== undefined && body.inmobiliariaId !== reservaActual.inmobiliariaId) {
      const err: any = new Error('No se puede cambiar la inmobiliaria de una reserva ya creada');
      err.status = 400;
      throw err;
    }

    // Impedir que INMOBILIARIA cambie fechas de reserva
    if (user?.role === 'INMOBILIARIA') {
      if (body.fechaReserva !== undefined) {
        const err: any = new Error('El rol INMOBILIARIA no puede modificar la fecha de reserva');
        err.status = 403;
        throw err;
      }
      if (body.fechaFinReserva !== undefined) {
        const err: any = new Error('El rol INMOBILIARIA no puede modificar el plazo de reserva');
        err.status = 403;
        throw err;
      }
    }

    // Construir dataToUpdate
    const dataToUpdate: any = {};
    if (body.fechaReserva !== undefined) {
      dataToUpdate.fechaReserva = new Date(body.fechaReserva);
    }
    if (body.clienteId !== undefined) {
      dataToUpdate.clienteId = body.clienteId;
    }
    if (body.inmobiliariaId !== undefined) {
      dataToUpdate.inmobiliariaId = body.inmobiliariaId;
    }
    if (body.sena !== undefined) {
      dataToUpdate.sena = body.sena;
    }
    if (body.monedaSena !== undefined) {
      dataToUpdate.monedaSena = body.monedaSena;
    }
    if (body.estado !== undefined) {
      dataToUpdate.estado = body.estado;
    }
    if (body.numero !== undefined) {
      dataToUpdate.numero = body.numero;
    }
    if (body.fechaFinReserva !== undefined) {
      dataToUpdate.fechaFinReserva = new Date(body.fechaFinReserva);
    }

    const reservaInclude = {
      cliente: {
        select: { id: true, nombre: true, apellido: true, razonSocial: true },
      },
      inmobiliaria: {
        select: { id: true, nombre: true },
      },
      lote: {
        select: {
          id: true,
          precio: true,
          mapId: true,
          numero: true,
          fraccion: { select: { numero: true } },
        },
      },
    };

    const estadoCambia =
      body.estado !== undefined && body.estado !== reservaActual.estado;
    const requiereSyncLote =
      estadoCambia &&
      (body.estado === EstadoReserva.CANCELADA ||
        body.estado === EstadoReserva.RECHAZADA ||
        body.estado === EstadoReserva.EXPIRADA ||
        body.estado === EstadoReserva.ACTIVA);

    let row: Awaited<ReturnType<typeof prisma.reserva.update>>;

    if (requiereSyncLote) {
      // #394: la transición se valida arriba contra una lectura previa; acá se confirma contra el
      // estado vigente. Orden: lote (serialización, ver loteLock.ts) → reserva → promoción.
      // - La escritura de la reserva está condicionada al estado validado y a que no esté consumida:
      //   si otra transición confirmó antes (cancelar, expirar, aceptar, una venta), afecta 0 filas
      //   y responde 409 sin tocar el lote.
      // - La reactivación vuelve a verificar, con el lote bloqueado, que esté disponible y sin otra
      //   reserva vigente ni prioridad activa, y lo marca RESERVADO con una escritura condicionada.
      row = await prisma.$transaction(async (tx) => {
        await bloquearLote(tx, reservaActual.loteId);
        await assertSenaSinCambios(tx, id, body, dataToUpdate);
        await aplicarRectificacionMoneda(tx, id, reservaActual.moneda, body, dataToUpdate);

        const { count } = await tx.reserva.updateMany({
          where: { id, estado: reservaActual.estado, ventaId: null, moneda: reservaActual.moneda },
          data: dataToUpdate,
        });
        if (count !== 1) throw reservaCambioError();

        if (
          body.estado === EstadoReserva.CANCELADA ||
          body.estado === EstadoReserva.RECHAZADA ||
          body.estado === EstadoReserva.EXPIRADA
        ) {
          await restoreLoteAfterReservaEnd({ id, loteId: reservaActual.loteId }, tx);
        } else if (body.estado === EstadoReserva.ACTIVA) {
          await ocuparLoteAlReactivar(tx, { id, loteId: reservaActual.loteId });
        }

        return tx.reserva.findUniqueOrThrow({ where: { id }, include: reservaInclude });
      });
    } else {
      // Sin transición que sincronice el lote, la edición igual toma el lock del lote (mismo orden que
      // `createVenta`, que lo bloquea antes de consumir la reserva) y decide sobre la reserva vigente:
      // - si la venta la consumió antes, los campos protegidos se comparan contra lo confirmado y un
      //   cambio efectivo responde 409 sin escribir nada;
      // - si la edición confirma antes, la venta encuentra la reserva cambiada (ver `createVenta`).
      row = await prisma.$transaction(async (tx) => {
        await bloquearLote(tx, reservaActual.loteId);
        const vigente = await tx.reserva.findUniqueOrThrow({
          where: { id },
          select: SELECT_PROTECCION_RESERVA,
        });
        protegerReservaConsumida(vigente, dataToUpdate);
        await assertSenaSinCambios(tx, id, body, dataToUpdate);
        await aplicarRectificacionMoneda(tx, id, reservaActual.moneda, body, dataToUpdate);
        if (Object.keys(dataToUpdate).length === 0) {
          return tx.reserva.findUniqueOrThrow({ where: { id }, include: reservaInclude });
        }
        return tx.reserva.update({
          where: { id },
          data: dataToUpdate,
          include: reservaInclude,
        });
      });
    }

    return row;
  } catch (e) {
    throw mapPrismaError(e);
  }
}

// ==============================
// Eliminar reserva (Soft Delete - estadoOperativo)
// ==============================
// Solo permite eliminar reservas en estados: CANCELADA, EXPIRADA, RECHAZADA
// NO modifica el lote ni el estado comercial de la reserva
export async function eliminarReserva(
  id: number,
  user?: { role: string; inmobiliariaId?: number | null }
): Promise<any> {
  try {
    const reserva = await prisma.reserva.findUnique({
      where: { id },
      include: {
        cliente: {
          select: { id: true, nombre: true, apellido: true, razonSocial: true },
        },
        inmobiliaria: {
          select: { id: true, nombre: true },
        },
        lote: {
          select: { 
            id: true, 
            precio: true, 
            mapId: true,
            numero: true,
            fraccion: {
              select: { numero: true }
            }
          },
        },
      },
    });

    if (!reserva) {
      const err: any = new Error('La reserva no existe');
      err.statusCode = 404;
      throw err;
    }

    if (user?.role === 'INMOBILIARIA') {
      assertReservaOwnership(user, reserva, 'No tienes permiso para eliminar esta reserva');
    }

    // Validar que no esté ya eliminada
    if (reserva.estadoOperativo === 'ELIMINADO') {
      const err: any = new Error('La reserva ya está eliminada.');
      err.statusCode = 409;
      throw err;
    }

    // Validar que el estado permita eliminación lógica
    // Solo se puede eliminar si está en: CANCELADA, EXPIRADA, RECHAZADA
    const estadosPermitidos: EstadoReserva[] = [EstadoReserva.CANCELADA, EstadoReserva.EXPIRADA, EstadoReserva.RECHAZADA];
    if (!estadosPermitidos.includes(reserva.estado)) {
      const err: any = new Error(`No se puede eliminar una reserva en estado ${reserva.estado}. Solo se pueden eliminar reservas en estado CANCELADA, EXPIRADA o RECHAZADA.`);
      err.statusCode = 409;
      throw err;
    }

    // Eliminar lógicamente: solo cambia estadoOperativo a ELIMINADO
    // NO modifica el estado comercial ni el lote
    const row = await prisma.reserva.update({
      where: { id },
      data: {
        estadoOperativo: 'ELIMINADO',
      },
      include: {
        cliente: {
          select: { id: true, nombre: true, apellido: true, razonSocial: true },
        },
        inmobiliaria: {
          select: { id: true, nombre: true },
        },
        lote: {
          select: { 
            id: true, 
            precio: true, 
            mapId: true,
            numero: true,
            fraccion: {
              select: { numero: true }
            }
          },
        },
      },
    });

    return row;
  } catch (e: any) {
    if (e.statusCode) {
      throw e;
    }
    throw mapPrismaError(e);
  }
}

// ==============================
// Reactivar reserva (estadoOperativo)
// ==============================
export async function reactivarReserva(
  id: number,
  user?: { role: string; inmobiliariaId?: number | null }
): Promise<any> {
  try {
    const reserva = await prisma.reserva.findUnique({
      where: { id },
      include: {
        cliente: {
          select: { id: true, nombre: true, apellido: true, razonSocial: true },
        },
        inmobiliaria: {
          select: { id: true, nombre: true },
        },
        lote: {
          select: { 
            id: true, 
            precio: true, 
            mapId: true,
            numero: true,
            fraccion: {
              select: { numero: true }
            }
          },
        },
      },
    });

    if (!reserva) {
      const err: any = new Error('La reserva no existe');
      err.statusCode = 404;
      throw err;
    }

    if (user?.role === 'INMOBILIARIA') {
      assertReservaOwnership(user, reserva, 'No tienes permiso para reactivar esta reserva');
    }

    // Validar que no esté ya operativa
    if (reserva.estadoOperativo === 'OPERATIVO') {
      const err: any = new Error('La reserva ya está operativa.');
      err.statusCode = 409;
      throw err;
    }

    // Reactivar: solo cambia estadoOperativo a OPERATIVO (no valida lote disponible, plazos, etc.)
    const updated = await prisma.reserva.update({
      where: { id },
      data: {
        estadoOperativo: 'OPERATIVO',
      },
      include: {
        cliente: {
          select: { id: true, nombre: true, apellido: true, razonSocial: true },
        },
        inmobiliaria: {
          select: { id: true, nombre: true },
        },
        lote: {
          select: { 
            id: true, 
            precio: true, 
            mapId: true,
            numero: true,
            fraccion: {
              select: { numero: true }
            }
          },
        },
      },
    });

    return updated;
  } catch (e: any) {
    if (e.statusCode) {
      throw e;
    }
    throw mapPrismaError(e);
  }
}
// ==============================
// Obtener historial de ofertas de una reserva
// ==============================
export async function getOfertasByReservaId(reservaId: number, user: ReservaActor | undefined) {
  const actor = requireReservaActor(user);
  const reserva = await prisma.reserva.findUnique({
    where: { id: reservaId },
    select: { id: true, inmobiliariaId: true },
  });
  if (!reserva) {
    const err: any = new Error('La reserva no existe');
    err.status = 404;
    throw err;
  }
  if (actor.role === 'INMOBILIARIA') {
    assertReservaOwnership(actor, reserva, 'No puedes ver esta reserva');
  }
  return prisma.ofertaReserva.findMany({
    where: { reservaId },
    orderBy: { createdAt: 'desc' },
  });
}

// ==============================
// Crear una oferta (contraoferta/aceptación/rechazo)
// ==============================
export async function createOfertaReserva(reservaId: number, data: any, user: any) {
  // data: { monto, motivo, action: 'CONTRAOFERTAR' | 'ACEPTAR' | 'RECHAZAR' }
  const reserva = await prisma.reserva.findUnique({ 
      where: { id: reservaId },
      include: {
          inmobiliaria: {
              select: { id: true, nombre: true }
          }
      } 
  });
  if (!reserva) {
    const err: any = new Error("Reserva no encontrada");
    err.status = 404;
    throw err;
  }

  if (user?.role === 'INMOBILIARIA') {
    assertReservaOwnership(user, reserva, 'No tienes permiso para operar esta reserva');
  }

  if (reserva.ventaId != null) {
    const err: any = new Error(
      'Esta reserva ya fue consumida por una venta y no admite nuevas negociaciones',
    );
    err.status = 400;
    throw err;
  }

  if (data.action !== undefined && data.action !== null && !isValidReservaOfertaAction(data.action)) {
    const err: any = new Error('Acción de oferta inválida');
    err.status = 400;
    throw err;
  }

  // AI-067: la oferta está en la moneda de la reserva. Si el formulario se preparó con otra (la moneda se
  // rectificó mientras tanto), el importe no corresponde: 409 sin registrar la oferta.
  if (data.moneda != null && data.moneda !== reserva.moneda) {
    const err: any = new Error(MENSAJE_RESERVA_MONEDA_CAMBIO);
    err.status = 409;
    throw err;
  }

  const action: ReservaOfertaAction = data.action ?? 'CONTRAOFERTAR';
  const estadoDestino = getReservaStateForOfertaAction(reserva.estado, action);
  if (estadoDestino === null) {
    const err: any = new Error(
      `No se puede ${action} una reserva en estado ${reserva.estado}`,
    );
    err.status = 400;
    throw err;
  }

  // Determine owner details
  let nombreEfector = "Desconocido";
  let efectorId = null;
  const isInmobiliaria = user.role === 'INMOBILIARIA';
  // Use existing enum OwnerPrioridad to distinguish actions
  const ownerType = isInmobiliaria ? OwnerPrioridad.INMOBILIARIA : OwnerPrioridad.CCLF;

  if (isInmobiliaria) {
      // Per user request: Inherit from the reservation because that is the agency negotiating.
      if (reserva.inmobiliaria) {
          nombreEfector = reserva.inmobiliaria.nombre;
          efectorId = reserva.inmobiliaria.id;
      } else {
          // Fallback if for some reason it's missing (though it should exist for INMO reservations)
           // Or maybe the user is an external agent? But the logic implies the res belongs to an inmo.
           // If user has inmoId, use that as fallback
          if (user.inmobiliariaId) {
             efectorId = user.inmobiliariaId;
             const inmo = await prisma.inmobiliaria.findUnique({where: {id: efectorId}, select: {nombre: true}});
             nombreEfector = inmo?.nombre || "Inmobiliaria";
          } else {
             nombreEfector = "Inmobiliaria";
          }
      }
  } else {
      // Para admin/gestor
      nombreEfector =  "La Federala"; 
  }



  // Transacción. #394: el estado de la reserva se validó sobre una lectura previa; acá se confirma
  // con el lote bloqueado (orden lote → reserva → promoción) y una escritura condicionada al estado
  // validado y a que no esté consumida. Si otra transición confirmó antes (expiración, cancelación,
  // otra oferta, una venta), responde 409 sin registrar la oferta.
  return prisma.$transaction(async (tx) => {
    await bloquearLote(tx, reserva.loteId);

    const { count } = await tx.reserva.updateMany({
      where: { id: reservaId, estado: reserva.estado, ventaId: null, moneda: reserva.moneda },
      data: {
        ofertaActual: data.monto,
        estado: estadoDestino,
      },
    });
    if (count !== 1) throw reservaCambioError();

    // Registro de la oferta
    // Nota: Si es rechazo, igual creamos el registro para historial explicando el motivo
    const oferta = await tx.ofertaReserva.create({
      data: {
        reservaId,
        monto: data.monto, // Puede ser el mismo monto anterior si solo rechaza o acepta, o nuevo si contraoferta
        motivo: data.motivo,
        nombreEfector,
        efectorId,
        ownerType,
      }
    });

    const reservaUpdated = await tx.reserva.findUniqueOrThrow({ where: { id: reservaId } });

    if (action === 'RECHAZAR') {
      await restoreLoteAfterReservaEnd(reserva, tx);
    }

    return { oferta, reserva: reservaUpdated };
  });
}
