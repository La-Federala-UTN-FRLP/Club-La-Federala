// src/services/reserva.service.ts
import prisma from '../config/prisma'; 
import { EstadoLote, EstadoReserva, EstadoPrioridad, OwnerPrioridad, EstadoOperativo, Prisma } from '../generated/prisma';
import { updateLoteState } from './lote.service';
import { assertInmobiliariaAsignable } from '../utils/inmobiliaria.utils';
import { ESTADO_LOTE_OP } from '../domain/loteState/loteState.types';
import { assertLoteOperableFor, assertReservaUnicaVigente } from '../domain/loteState/loteState.rules';
import { liberarLoteDeOperacion } from './promocion.service';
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
function mapPrismaError(e: unknown) {
  if (e instanceof Prisma.PrismaClientKnownRequestError) {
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
 * restaura una promoción que ya no existe. Orden de locks: reserva → lote → promoción.
 */
async function restoreLoteAfterReservaEnd(
  reserva: { id: number; loteId: number },
  tx: Prisma.TransactionClient,
): Promise<void> {
  await liberarLoteDeOperacion(tx, reserva.loteId, { tipo: 'reserva', id: reserva.id });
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
  const row = await prisma.reserva.findMany({ where: { inmobiliariaId: id } });
  if (!row) {
    const err: any = new Error('Inmobialiaria no existe');
    err.status = 404;
    throw err;
  }
  return row; // devolvemos el registro tal cual viene de Prisma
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
  }>,
  user?: { role: string; inmobiliariaId?: number | null }
): Promise<any> {
  try {
    // Obtener reserva actual para validaciones
    const reservaActual = await prisma.reserva.findUnique({
      where: { id },
      select: { estado: true, inmobiliariaId: true, loteId: true, loteEstadoAlCrear: true, ventaId: true }
    });

    if (!reservaActual) {
      const err: any = new Error('La reserva no existe');
      err.status = 404;
      throw err;
    }

    // BLOQUEO CRÍTICO: Si la reserva está consumida por una venta, no se puede modificar el estado
    if (reservaActual.ventaId != null && body.estado !== undefined) {
      const err: any = new Error('Esta reserva ya fue consumida por una venta y no se puede modificar su estado');
      err.status = 400;
      throw err;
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

      // Validar que no exista otra reserva vigente en el lote
      const otraReservaVigente = await prisma.reserva.findFirst({
        where: {
          loteId: reservaActual.loteId,
          id: { not: id }, // Excluir la reserva actual
          estado: { in: [EstadoReserva.ACTIVA, EstadoReserva.ACEPTADA] },
        },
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
      const allowedFields = ['fechaReserva', 'clienteId', 'sena', 'estado', 'fechaFinReserva'];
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
      row = await prisma.$transaction(async (tx) => {
        const updated = await tx.reserva.update({
          where: { id },
          data: dataToUpdate,
          include: reservaInclude,
        });

        if (
          body.estado === EstadoReserva.CANCELADA ||
          body.estado === EstadoReserva.RECHAZADA ||
          body.estado === EstadoReserva.EXPIRADA
        ) {
          await restoreLoteAfterReservaEnd(updated, tx);
        } else if (body.estado === EstadoReserva.ACTIVA) {
          await updateLoteState(updated.loteId, ESTADO_LOTE_OP.RESERVADO, tx);
        }

        return updated;
      });
    } else {
      row = await prisma.reserva.update({
        where: { id },
        data: dataToUpdate,
        include: reservaInclude,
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



  // Transaction
  return prisma.$transaction(async (tx) => {
    // 1. Crear registro de oferta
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

    const reservaUpdated = await tx.reserva.update({
        where: { id: reservaId },
        data: {
          ofertaActual: data.monto,
          estado: estadoDestino,
        },
    });

    if (action === 'RECHAZAR') {
      await restoreLoteAfterReservaEnd(reserva, tx);
    }

    return { oferta, reserva: reservaUpdated };
  });
}
