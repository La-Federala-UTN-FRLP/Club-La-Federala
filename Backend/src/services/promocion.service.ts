// src/services/promocion.service.ts
import prisma from '../config/prisma';
import { EstadoLote, EstadoPrioridad, Prisma } from '../generated/prisma';
import { decidirCierrePromocion, estadoLoteAlLiberar, promocionVigente } from '../domain/promocion/promocionCierre.rules';
import { whereReservaOcupaLote, whereVentaOcupaLote } from '../domain/loteState/loteState.rules';
import { bloquearLote, type LoteBloqueado } from './loteLock';
import { safeErrorForLog } from '../utils/safeErrorLog';

// ==============================
// Aplicar promoción a un lote
// ==============================
export async function aplicarPromocion(
  loteId: number,
  body: {
    precioPromocional: number;
    fin?: Date | null;
    explicacion?: string | null;
  }
) {
  // Verificar que el lote existe
  const lote = await prisma.lote.findUnique({
    where: { id: loteId },
  });

  if (!lote) {
    const err: any = new Error('Lote no encontrado');
    err.statusCode = 404;
    throw err;
  }

  // Solo permitir si el lote está DISPONIBLE
  if (lote.estado !== EstadoLote.DISPONIBLE) {
    const err: any = new Error('Solo se puede aplicar promoción a lotes en estado DISPONIBLE');
    err.statusCode = 400;
    throw err;
  }

  // Verificar que NO exista una promoción activa para ese lote
  const promocionActiva = await prisma.promocion.findFirst({
    where: {
      loteId,
      activa: true,
    },
  });

  if (promocionActiva) {
    const err: any = new Error('El lote ya tiene una promoción activa');
    err.statusCode = 409;
    throw err;
  }

  // Validar que el lote tenga precio
  if (lote.precio === null) {
    const err: any = new Error('El lote debe tener un precio para aplicar promoción');
    err.statusCode = 400;
    throw err;
  }

  // El precio promocional debe ser estrictamente menor al actual (bug QA 20).
  // Se compara en Decimal, el mismo tipo de la columna, para no perder precisión.
  if (new Prisma.Decimal(body.precioPromocional).gte(lote.precio)) {
    const err: any = new Error('El precio promocional debe ser menor al precio actual del lote');
    err.statusCode = 400;
    throw err;
  }

  const precioAnterior = lote.precio;

  // Ejecutar en transacción
  const resultado = await prisma.$transaction(async (tx) => {
    // Pasar el lote a EN_PROMOCION solo si sigue DISPONIBLE y con el precio validado: de dos
    // promociones concurrentes sobre el mismo lote, la segunda espera el lock de la fila, afecta 0
    // filas y se revierte con 409 sin crear la promoción. El precio en el where cubre una edición de
    // precio en paralelo (la comparación con el precio promocional se hizo sobre el valor leído).
    // Mismo patrón que createPrioridad y createReserva.
    const { count } = await tx.lote.updateMany({
      where: { id: loteId, estado: EstadoLote.DISPONIBLE, precio: lote.precio },
      data: {
        estado: EstadoLote.EN_PROMOCION,
        precio: body.precioPromocional,
      },
    });
    if (count !== 1) {
      const err: any = new Error('El lote ya no está disponible para aplicar la promoción: otra operación lo modificó. Volvé a intentarlo.');
      err.statusCode = 409;
      throw err;
    }

    // Crear promoción
    const promocion = await tx.promocion.create({
      data: {
        loteId,
        precioAnterior,
        precioPromocional: body.precioPromocional,
        estadoAnterior: lote.estado,
        inicio: new Date(),
        fin: body.fin ? (typeof body.fin === 'string' ? new Date(body.fin) : body.fin) : null,
        activa: true,
        explicacion: body.explicacion || null,
      },
    });

    return promocion;
  });

  return resultado;
}

// ==============================
// Cierre de promociones (#393, RN-005 / R-03)
// ==============================
// Orden de locks: ver loteLock.ts. El lote se bloquea antes que la promoción en todos los caminos.

/**
 * Cierra una promoción dentro de una transacción que ya bloqueó el lote: la marca inactiva
 * (condicionado a que siga activa) y restaura sobre el lote lo que decidirCierrePromocion indique,
 * con una escritura condicionada a los valores leídos bajo el lock. Devuelve el lote resultante, o
 * null si la promoción ya estaba cerrada (otra operación ganó la carrera: no se toca nada).
 */
async function cerrarPromocionBloqueada(
  tx: Prisma.TransactionClient,
  loteId: number,
  lote: LoteBloqueado,
  promocion: { id: number; estadoAnterior: EstadoLote; precioAnterior: Prisma.Decimal; precioPromocional: Prisma.Decimal },
): Promise<LoteBloqueado | null> {
  const cerrada = await tx.promocion.updateMany({
    where: { id: promocion.id, activa: true },
    data: { activa: false },
  });
  if (cerrada.count !== 1) return null;

  const loteData = decidirCierrePromocion(lote, promocion);
  if (Object.keys(loteData).length === 0) return lote;

  const restaurado = await tx.lote.updateMany({
    where: { id: loteId, estado: lote.estado, precio: lote.precio },
    data: loteData,
  });
  // Con la fila bloqueada no debería ocurrir; si ocurre, se revierte también el cierre.
  if (restaurado.count !== 1) throw new Error(`El lote ${loteId} cambió durante el cierre de la promoción ${promocion.id}`);
  return { estado: loteData.estado ?? lote.estado, precio: loteData.precio ?? lote.precio };
}

/** Cierra todas las promociones activas de un lote ya bloqueado. Devuelve cuántas cerró. */
async function cerrarActivasConLoteBloqueado(tx: Prisma.TransactionClient, loteId: number, lote: LoteBloqueado): Promise<number> {
  const activas = await tx.promocion.findMany({ where: { loteId, activa: true }, orderBy: { id: 'asc' } });
  let cerradas = 0;
  for (const promocion of activas) {
    const resultado = await cerrarPromocionBloqueada(tx, loteId, lote, promocion);
    if (resultado) {
      lote = resultado;
      cerradas++;
    }
  }
  return cerradas;
}

/**
 * Consumo de la promoción al vender (R-03.3): cierra las promociones activas del lote dentro de la
 * transacción de createVenta, después de que esa transacción marcó el lote VENDIDO (orden
 * lote → promoción). La venta es dueña del lote en ese momento. Devuelve cuántas cerró.
 */
export async function cerrarPromocionesActivasDelLote(tx: Prisma.TransactionClient, loteId: number): Promise<number> {
  const lote = await bloquearLote(tx, loteId);
  if (!lote) return 0;
  return cerrarActivasConLoteBloqueado(tx, loteId, lote);
}

/**
 * Efectos sobre el lote de cancelar una venta (R-03.4), dentro de la transacción de la cancelación
 * y solo si esa transacción fue la que pasó la venta a CANCELADA. Bajo el lock del lote, actúa solo
 * si la venta sigue siendo la dueña del lote: el lote está VENDIDO y no hay otra venta en curso o
 * escriturada sobre él. En ese caso lo pasa a DISPONIBLE y cierra una promoción heredada que siguiera
 * activa (datos anteriores a #393), restaurando el precio de lista si conservaba el promocional.
 * Si no, no toca nada: una cancelación anterior no libera el lote ni cierra la promoción de una
 * operación posterior. Devuelve si liberó el lote.
 */
export async function liberarLoteDeVentaCancelada(tx: Prisma.TransactionClient, loteId: number, ventaId: number): Promise<boolean> {
  const lote = await bloquearLote(tx, loteId);
  if (!lote || lote.estado !== EstadoLote.VENDIDO) return false;
  const otraVenta = await tx.venta.count({ where: whereVentaOcupaLote(loteId, ventaId) });
  if (otraVenta > 0) return false;

  await tx.lote.updateMany({ where: { id: loteId, estado: EstadoLote.VENDIDO }, data: { estado: EstadoLote.DISPONIBLE } });
  await cerrarActivasConLoteBloqueado(tx, loteId, { ...lote, estado: EstadoLote.DISPONIBLE });
  return true;
}

export type OperacionQueLiberaLote = { tipo: 'reserva' | 'prioridad'; id: number };

/**
 * Libera el lote al terminar una reserva o una prioridad (R-03.1, R-03.2), dentro de la transacción
 * que la termina y después de haberla sacado de su estado vigente. Bajo el lock del lote, actúa solo
 * si la operación que termina sigue siendo la dueña del estado del lote:
 * - el lote está RESERVADO (reserva) o CON_PRIORIDAD (prioridad), y
 * - no hay otra reserva que ocupe el lote (whereReservaOcupaLote: las consumidas por una venta no
 *   cuentan) ni otra prioridad ACTIVA.
 * Si no, no toca nada: el fin tardío de una operación anterior no libera el lote, no cierra
 * promociones ni cambia precios de una operación posterior. Si es la dueña:
 * - una promoción activa ya vencida (el job todavía no la procesó) se cierra acá, definitivamente;
 * - el lote pasa a EN_PROMOCION si queda una promoción activa y vigente; si no, a DISPONIBLE.
 * No depende del estado del lote al crear la operación: nunca restaura una promoción que ya no existe.
 */
export async function liberarLoteDeOperacion(
  tx: Prisma.TransactionClient,
  loteId: number,
  operacion: OperacionQueLiberaLote,
  now: Date = new Date(),
): Promise<void> {
  const estadoEsperado = operacion.tipo === 'reserva' ? EstadoLote.RESERVADO : EstadoLote.CON_PRIORIDAD;
  const lote = await bloquearLote(tx, loteId);
  if (!lote || lote.estado !== estadoEsperado) return;

  const otra = operacion.tipo === 'reserva'
    ? await tx.reserva.count({ where: whereReservaOcupaLote(loteId, operacion.id) })
    : await tx.prioridad.count({ where: { loteId, id: { not: operacion.id }, estado: EstadoPrioridad.ACTIVA } });
  if (otra > 0) return;

  const estado = await resolverPromocionesAlLiberar(tx, loteId, lote, now);

  await tx.lote.updateMany({
    where: { id: loteId, estado: estadoEsperado },
    data: { estado },
  });
}

/**
 * Con el lote ya bloqueado: cierra definitivamente las promociones activas vencidas (aunque el job
 * todavía no las haya procesado; el precio de lista vuelve solo si el lote conserva el promocional)
 * y devuelve el estado que corresponde al liberar el lote: EN_PROMOCION si queda una promoción
 * activa y vigente, DISPONIBLE si no. Una promoción quitada o vencida antes no se recupera.
 */
async function resolverPromocionesAlLiberar(
  tx: Prisma.TransactionClient,
  loteId: number,
  lote: LoteBloqueado,
  now: Date,
): Promise<EstadoLote> {
  const activas = await tx.promocion.findMany({ where: { loteId, activa: true }, orderBy: { id: 'asc' } });
  let hayVigente = false;
  for (const promocion of activas) {
    if (promocionVigente(promocion, now)) {
      hayVigente = true;
      continue;
    }
    const resultado = await cerrarPromocionBloqueada(tx, loteId, lote, promocion);
    if (resultado) lote = resultado;
  }
  return estadoLoteAlLiberar(hayVigente);
}

/**
 * Habilitar un lote No Disponible desde el editor (#396, decisión aprobada): mismo criterio que
 * liberar un lote al terminar una reserva o una prioridad (R-03.1). Vuelve a EN_PROMOCION si tiene
 * una promoción activa y vigente (sin extender su fin); una activa vencida se cierra acá y el lote
 * vuelve a DISPONIBLE. Debe llamarse con el lote bloqueado y todavía NO_DISPONIBLE; devuelve el
 * estado que debe escribir el llamador.
 */
export async function estadoAlHabilitarLote(
  tx: Prisma.TransactionClient,
  loteId: number,
  now: Date = new Date(),
): Promise<EstadoLote> {
  const lote = await bloquearLote(tx, loteId);
  if (!lote || lote.estado !== EstadoLote.NO_DISPONIBLE) {
    throw new Error(`El lote ${loteId} no está No Disponible al habilitarlo`);
  }
  return resolverPromocionesAlLiberar(tx, loteId, lote, now);
}

export type ResultadoCierrePromocion = 'cerrada' | 'ya_cerrada';

/**
 * Cierra una promoción por expiración o finalización manual (R-03.5, R-03.6), en su propia
 * transacción. Bloquea el lote y recién entonces relee la promoción: si ya no está activa (otra
 * expiración, un quitar o una venta ganó la carrera), no se toca nada. Así una promoción vieja nunca
 * restaura el lote de una posterior y repetir el cierre no tiene efectos.
 */
async function cerrarPromocion(promocionId: number, loteId: number): Promise<ResultadoCierrePromocion> {
  return prisma.$transaction(async (tx) => {
    const lote = await bloquearLote(tx, loteId);
    const promocion = await tx.promocion.findUnique({ where: { id: promocionId } });
    if (!lote || !promocion || !promocion.activa || promocion.loteId !== loteId) return 'ya_cerrada';
    const resultado = await cerrarPromocionBloqueada(tx, loteId, lote, promocion);
    return resultado ? 'cerrada' : 'ya_cerrada';
  });
}

/**
 * Expira las promociones activas con fin vencido (la usa el job de expiraciones). Cada una se cierra
 * en su propia transacción, definitivamente, cualquiera sea el estado del lote; una que falla no
 * frena a las demás y se reintenta en la próxima corrida.
 */
export async function expirePromocionesVencidas(now: Date = new Date()): Promise<{ expired: number }> {
  const vencidas = await prisma.promocion.findMany({
    where: { activa: true, fin: { not: null, lte: now } },
    select: { id: true, loteId: true },
    orderBy: { id: 'asc' },
  });

  let expired = 0;
  for (const promocion of vencidas) {
    try {
      if ((await cerrarPromocion(promocion.id, promocion.loteId)) === 'cerrada') expired++;
    } catch (error) {
      console.error(`[expirePromotions] Error al expirar promoción ${promocion.id}:`, safeErrorForLog(error));
    }
  }
  return { expired };
}

// ==============================
// Quitar promoción de un lote
// ==============================
/**
 * Finalización manual (R-03.6): permitida aunque el lote esté reservado o con prioridad. No cancela
 * esas operaciones ni cambia su estado; al terminar, el lote no vuelve a EN_PROMOCION porque la
 * promoción ya no está activa.
 */
export async function quitarPromocion(loteId: number) {
  // Buscar promoción activa del lote
  const promocion = await prisma.promocion.findFirst({
    where: {
      loteId,
      activa: true,
    },
  });

  if (!promocion) {
    const err: any = new Error('No existe una promoción activa para este lote');
    err.statusCode = 404;
    throw err;
  }

  if ((await cerrarPromocion(promocion.id, loteId)) === 'ya_cerrada') {
    // Otra operación la cerró entre la búsqueda y el cierre: mismo 404 que si no existiera.
    const err: any = new Error('No existe una promoción activa para este lote');
    err.statusCode = 404;
    throw err;
  }

  return promocion;
}

// ==============================
// Obtener promoción activa de un lote
// ==============================
export async function getPromocionActiva(loteId: number, role?: string) {
  const promocion = await prisma.promocion.findFirst({
    where: {
      loteId,
      activa: true,
    },
    include: {
      lote: {
        select: {
          id: true,
          estado: true,
          precio: true,
        },
      },
    },
  });

  // Para INMOBILIARIA un lote NO_DISPONIBLE responde como sin promoción, igual que un lote
  // inexistente: no revela que el lote existe.
  if (role === 'INMOBILIARIA' && promocion?.lote.estado === EstadoLote.NO_DISPONIBLE) {
    return null;
  }
  return promocion;
}








