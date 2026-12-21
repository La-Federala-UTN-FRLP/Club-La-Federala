import prisma from '../config/prisma';
import { Venta, EstadoReserva, EstadoPrioridad, EstadoLote, EstadoOperativo, EstadoVenta, Prisma } from '../generated/prisma';
import { PostVentaRequest, PutVentaRequest } from '../types/interfacesCCLF';
import { assertLoteOperableFor, whereReservaOcupaLote } from '../domain/loteState/loteState.rules';
import { cerrarPromocionesActivasDelLote, liberarLoteDeVentaCancelada } from './promocion.service';
import { bloquearLote } from './loteLock';
import { bloquearVenta } from './ventaLock';
import { 
    assertTransicionEstadoValida, 
    assertCamposObligatoriosPorEstado,
    assertVentaEliminable
} from '../domain/ventaState/ventaState.rules';
import { isFederalaInmobiliaria, assertInmobiliariaAsignable, assertInmobiliariaOperativa } from '../utils/inmobiliaria.utils';
import { montoVentaEsperadoDesdeReserva } from '../domain/reserva/reservaMontoVenta.utils';
import { igualesImportes } from '../domain/pagoState/pagoState.rules';

const VENTA_INCLUDE = {
    comprador: true,
    compradores: true,
    lote: { include: { propietario: true, fraccion: { select: { numero: true } } } },
    inmobiliaria: true,
    /**
     * Plan vigente (tabla ventas: Con plan / Sin plan; acceso Pagos en canceladas). Tiene moneda
     * propia (AI-071), que puede diferir de Venta.moneda: la ficha muestra cada importe en la suya.
     */
    planPagos: {
        where: { esVigente: true },
        select: { id: true, moneda: true },
    },
    _count: {
        select: {
            planPagos: true,
            pagosRegistrados: true,
        },
    },
    // AI-067: una venta desde reserva hereda su moneda (el frontend no ofrece rectificarla).
    // AI-080: la seña va con su propia moneda, que puede no ser la de la venta.
    reservaConsumo: { select: { id: true, sena: true, monedaSena: true } },
} as const;

type VentaActor = {
    role: string;
    inmobiliariaId?: number | null;
};

function forbidVenta(message: string): never {
    const err: any = new Error(message);
    err.status = 403;
    err.statusCode = 403;
    throw err;
}

function requireVentaActor(user: VentaActor | undefined): VentaActor {
    if (user == null) {
        forbidVenta('No tienes permisos para esta acción');
    }
    return user;
}

function requireInmobiliariaContext(actor: VentaActor): number {
    if (actor.inmobiliariaId == null) {
        forbidVenta('El usuario INMOBILIARIA no tiene una inmobiliaria asociada');
    }
    return actor.inmobiliariaId;
}

function assertVentaOwnership(
    actor: VentaActor,
    venta: { inmobiliariaId?: number | null },
    message = 'No tienes permiso para operar esta venta',
): void {
    if (actor.role !== 'INMOBILIARIA') {
        return;
    }
    const tenantId = requireInmobiliariaContext(actor);
    if (venta.inmobiliariaId !== tenantId) {
        forbidVenta(message);
    }
}

/** Unifica legacy compradorId y nuevo compradores[] en una lista de IDs */
function resolveCompradorIds(data: { compradorId?: number; compradores?: { personaId: number }[] }): number[] {
    if (data.compradores && data.compradores.length > 0) {
        return data.compradores.map(c => c.personaId);
    }
    if (data.compradorId != null) {
        return [data.compradorId];
    }
    return [];
}

// Campos del contrato de actualización (updateVentaSchema) que se escriben tal cual o como fecha.
// compradores se trata aparte (set + sync legacy de compradorId).
// loteId no está: la asociación venta-lote es inmutable (#397).
const VENTA_UPDATE_FIELDS = [
    'monto', 'moneda', 'estado', 'estadoCobro', 'motivoCancelacion',
    'tipoPago', 'compradorId', 'inmobiliariaId', 'numero',
] as const;
const VENTA_UPDATE_DATE_FIELDS = ['fechaVenta', 'plazoEscritura', 'fechaEscrituraReal', 'fechaCancelacion'] as const;

/**
 * Arma el data de prisma.venta.update solo con los campos del contrato de actualización.
 * Estado operativo, baja y relaciones (planes, pagos, archivos, reserva) tienen flujos
 * propios: aunque lleguen en el input, no se escriben desde acá.
 */
function buildVentaUpdateData(updateData: PutVentaRequest): Record<string, unknown> {
    const input = updateData as unknown as Record<string, unknown>;
    const data: Record<string, unknown> = {};
    for (const field of VENTA_UPDATE_FIELDS) {
        if (input[field] !== undefined) data[field] = input[field];
    }
    for (const field of VENTA_UPDATE_DATE_FIELDS) {
        const value = input[field];
        if (value !== undefined) data[field] = value ? new Date(value as string) : value;
    }
    return data;
}

// Filtros aceptados por el listado (el controller arma este objeto desde la query)
export type VentasListQuery = {
    estadoOperativo?: EstadoOperativo;
    estado?: EstadoVenta;
    loteId?: number;
};

export async function getAllVentas(
  query?: VentasListQuery,
  user?: { role: string; inmobiliariaId?: number | null }
): Promise<Venta[]> {
    const whereClause: Prisma.VentaWhereInput = {};

    if (user?.role === 'INMOBILIARIA' && user?.inmobiliariaId != null) {
      whereClause.inmobiliariaId = user.inmobiliariaId;
    }

    whereClause.estadoOperativo = query?.estadoOperativo || 'OPERATIVO';

    if (query?.loteId !== undefined) {
      whereClause.loteId = query.loteId;
    }

    if (query?.estado !== undefined) {
      whereClause.estado = query.estado;
    }

    return prisma.venta.findMany({
        where: whereClause,
        include: VENTA_INCLUDE,
        orderBy: { id: 'asc' },
    });
}

export async function getVentaById(id: number): Promise<Venta> {
    const venta = await prisma.venta.findUnique({
        where: { id },
        include: VENTA_INCLUDE,
    });

    if (!venta) {
        const error = new Error('Venta no encontrada');
        (error as any).statusCode = 404;
        throw error;
    }

    return venta;
}

export async function getVentasByInmobiliaria(
  inmobiliariaId: number,
  query: { estadoOperativo?: string } | undefined,
  user: VentaActor | undefined,
): Promise<Venta[]> {
    const actor = requireVentaActor(user);

    if (actor.role === 'INMOBILIARIA') {
        const tenantId = requireInmobiliariaContext(actor);
        if (tenantId !== inmobiliariaId) {
            forbidVenta('No tienes permiso para ver las ventas de esta inmobiliaria');
        }
    }

    const whereClause: any = { inmobiliariaId };
    whereClause.estadoOperativo = query?.estadoOperativo || 'OPERATIVO';

    const ventas = await prisma.venta.findMany({
        where: whereClause,
        include: VENTA_INCLUDE,
        orderBy: { fechaVenta: 'desc' },
    });
    if (ventas.length === 0) {
        const error = new Error('No se registran ventas para la inmobiliaria indicada') as any;
        error.statusCode = 404;
        throw error;
    }
    return ventas;
}

/**
 * Venta.numero es @unique: guardar un número ya tomado hace que Prisma lance P2002. Sin traducir,
 * el handler global responde el genérico "Violación de unicidad." (CONFLICT_UNIQUE), que no le dice
 * al usuario qué campo corregir ni lo reconoce el mapper del frontend (#411). Se traduce a un 409 de
 * dominio con el número que se intentó guardar; cualquier otro error vuelve tal cual para que lo
 * siga manejando quien corresponda.
 *
 * El texto es el que el mapper del frontend ya marca sobre el campo `numero`
 * (frontend/src/utils/ventaErrorMapper.js: /n[uú]mero.*existe/i, que exige "número" ANTES de
 * "existe"): cambiarlo vuelve a dejar el error sin campo en la UI.
 */
function mapNumeroDuplicado(e: unknown, numero: unknown): unknown {
    if (numero === undefined || numero === null) return e;
    if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== 'P2002') return e;
    const target = e.meta?.target;
    const campos = Array.isArray(target) ? target : typeof target === 'string' ? [target] : [];
    if (!campos.includes('numero')) return e;
    const error: any = new Error(`El número de venta ${numero} ya existe`);
    error.statusCode = 409;
    return error;
}

export async function createVenta(data: PostVentaRequest): Promise<Venta> {
    const loteExists = await prisma.lote.findUnique({
        where: { id: data.loteId },
    });

    if (!loteExists) {
        const error = new Error('Lote no encontrado');
        (error as any).statusCode = 404;
        throw error;
    }
    if (loteExists.estado === 'VENDIDO') {
        const error = new Error('El lote ya está vendido');
        (error as any).statusCode = 400;
        throw error;
    }
    assertLoteOperableFor('crear venta', loteExists.estado);

    const compradorIds = resolveCompradorIds(data);
    if (compradorIds.length === 0) {
        const error = new Error('Debe especificar al menos un comprador');
        (error as any).statusCode = 400;
        throw error;
    }

    for (const personaId of compradorIds) {
        const personaExists = await prisma.persona.findUnique({ where: { id: personaId } });
        if (!personaExists) {
            const error = new Error(`Comprador no encontrado (personaId: ${personaId})`);
            (error as any).statusCode = 404;
            throw error;
        }
    }

    const compradorIdPrincipal = compradorIds[0];

    // Reserva vigente del lote: ACEPTADA o ACTIVA, operativa, no consumida por otra venta
    const reservasVigentes = await prisma.reserva.findMany({
        where: {
            loteId: data.loteId,
            estadoOperativo: 'OPERATIVO',
            estado: { in: [EstadoReserva.ACEPTADA, EstadoReserva.ACTIVA] },
            ventaId: null,
        },
    });

    if (reservasVigentes.length > 1) {
        const error = new Error(
            `Conflicto: se encontraron ${reservasVigentes.length} reservas vigentes para el lote ${data.loteId}. Resolver manualmente.`
        );
        (error as any).statusCode = 409;
        throw error;
    }

    const reserva = reservasVigentes[0] ?? null;

    if (reserva) {
        // Si la reserva pertenece a una inmobiliaria externa (no Federala), la venta debe coincidir
        if (!isFederalaInmobiliaria(reserva.inmobiliariaId)) {
            if (data.inmobiliariaId !== reserva.inmobiliariaId) {
                const error = new Error(
                    `La inmobiliaria de la venta debe coincidir con la de la reserva (inmobiliariaId esperado: ${reserva.inmobiliariaId})`
                );
                (error as any).statusCode = 400;
                throw error;
            }
        }

        // VEN-06 (decisión del equipo): el cliente de la reserva vigente debe estar entre los compradores
        if (!compradorIds.includes(reserva.clienteId)) {
            const error = new Error(
                `La venta debe incluir entre sus compradores al cliente de la reserva vigente del lote (clienteId: ${reserva.clienteId})`
            );
            (error as any).statusCode = 400;
            throw error;
        }

        // AI-067: la venta desde una reserva hereda su moneda; no se pacta en otra. La moneda de la seña
        // (`monedaSena`, AI-080) no interviene.
        if (data.moneda !== undefined && data.moneda !== reserva.moneda) {
            const error = new Error(mensajeMonedaReservaDistinta(reserva.moneda));
            (error as any).statusCode = 400;
            throw error;
        }

        const montoEsperado = montoVentaEsperadoDesdeReserva(reserva);
        // #401 (AI-064): el monto de la venta es exactamente la oferta, sin tolerancia.
        if (!igualesImportes(Number(data.monto), montoEsperado)) {
            const error = new Error(
                `El monto de la venta debe coincidir con el monto de la reserva (esperado: ${montoEsperado.toFixed(2)})`
            );
            (error as any).statusCode = 400;
            throw error;
        }
    }

    // AI-067: moneda pactada. La venta directa puede ser en ARS o USD (USD si no se indica), aunque el
    // lote esté publicado en USD: no se compara con el precio del lote ni se convierte.
    const monedaVenta = reserva ? reserva.moneda : (data.moneda ?? 'USD');

    const estadoInicial = data.estado || 'INICIADA';
    assertCamposObligatoriosPorEstado(estadoInicial as any, {
        fechaEscrituraReal: data.fechaEscrituraReal ? new Date(data.fechaEscrituraReal) : null,
        fechaCancelacion: data.fechaCancelacion ? new Date(data.fechaCancelacion) : null,
        motivoCancelacion: data.motivoCancelacion,
    } as any);

    // D1: la venta no puede quedar a nombre de una inmobiliaria ELIMINADO
    await assertInmobiliariaAsignable(data.inmobiliariaId);

    // Transacción atómica: marcar lote VENDIDO (condicionado), crear venta, finalizar prioridad, consumir reserva
    const newVenta = await prisma.$transaction(async (tx) => {
        // Orden de locks: lote primero (ver loteLock.ts); todo lo que sigue se decide sobre el estado
        // vigente del lote y de su reserva.
        await bloquearLote(tx, data.loteId);

        // R-04: no se concreta una venta mientras el lote tenga una reserva vigente (no consumida)
        // en CONTRAOFERTA. La negociación se resuelve primero (aceptar → venta desde la reserva;
        // rechazar o expirar → venta directa). No se consume ni se cierra la negociación: se
        // responde 409 antes de cualquier escritura.
        const enContraoferta = await tx.reserva.count({
            where: { ...whereReservaOcupaLote(data.loteId), estado: EstadoReserva.CONTRAOFERTA },
        });
        if (enContraoferta > 0) {
            const error = new Error('No se puede concretar la venta mientras el lote tenga una reserva en contraoferta. Resolvé la negociación antes de continuar.');
            (error as any).statusCode = 409;
            throw error;
        }

        // Bug QA 23: el lote pasa a VENDIDO solo si sigue en el estado validado. De dos o más ventas
        // concurrentes sobre el mismo lote, las demás esperan el lock de la fila, afectan 0 filas y
        // se revierten con 409 sin crear la venta ni tocar prioridad o reserva.
        const { count } = await tx.lote.updateMany({
            where: { id: data.loteId, estado: loteExists.estado },
            data: { estado: EstadoLote.VENDIDO },
        });
        if (count !== 1) {
            const error = new Error('El lote ya no está disponible para vender: otra operación lo modificó. Volvé a intentarlo.');
            (error as any).statusCode = 409;
            throw error;
        }

        // R-03.3: vender consume la promoción del lote y la cierra definitivamente, en esta misma
        // transacción (después de escribir el lote: orden lote → promoción). Queda como historial; el
        // lote conserva VENDIDO y vuelve al precio de lista si tenía el promocional. El monto de la
        // venta es el informado: no se recalcula.
        await cerrarPromocionesActivasDelLote(tx, data.loteId);

        const venta = await tx.venta.create({
            data: {
                loteId: data.loteId,
                fechaVenta: new Date(data.fechaVenta),
                monto: data.monto,
                moneda: monedaVenta,
                estado: estadoInicial,
                estadoCobro: data.estadoCobro || 'PENDIENTE',
                plazoEscritura: data.plazoEscritura ? new Date(data.plazoEscritura) : null,
                fechaEscrituraReal: data.fechaEscrituraReal ? new Date(data.fechaEscrituraReal) : null,
                fechaCancelacion: data.fechaCancelacion ? new Date(data.fechaCancelacion) : null,
                motivoCancelacion: data.motivoCancelacion || null,
                tipoPago: data.tipoPago,
                compradorId: compradorIdPrincipal,
                inmobiliariaId: data.inmobiliariaId || null,
                numero: data.numero,
                createdAt: new Date(),
                compradores: {
                    connect: compradorIds.map(id => ({ id })),
                },
            },
            include: VENTA_INCLUDE,
        });

        // Finaliza la prioridad ACTIVA del lote, si la hay. Escritura condicionada: si otra
        // transición ya la cerró (p. ej. expiró), no se pisa su estado.
        await tx.prioridad.updateMany({
            where: { loteId: data.loteId, estado: EstadoPrioridad.ACTIVA },
            data: { estado: EstadoPrioridad.FINALIZADA },
        });

        if (reserva) {
            // #394: la reserva (estado, monto esperado, cliente) se validó antes de abrir la
            // transacción. Se consume con una escritura condicionada a ese estado y a que siga sin
            // venta: si otra transición confirmó antes (contraoferta, expiración, cancelación, otra
            // venta), afecta 0 filas y la venta entera se revierte con 409. Las transiciones de
            // reservas bloquean primero el lote, igual que esta transacción (sin ciclos de espera).
            // También se condiciona al cliente validado (VEN-06): una edición de la reserva que
            // confirmó antes con otro cliente revierte la venta en vez de dejarla con otro comprador.
            // AI-067: también a la moneda y a las ofertas validadas: una rectificación de la moneda de la
            // reserva que confirmó antes revierte la venta en vez de dejarla en otra moneda o importe.
            const { count: consumida } = await tx.reserva.updateMany({
                where: {
                    id: reserva.id, estado: reserva.estado, ventaId: null, clienteId: reserva.clienteId,
                    moneda: reserva.moneda, ofertaInicial: reserva.ofertaInicial, ofertaActual: reserva.ofertaActual,
                },
                data: {
                    ventaId: venta.id,
                    ...(reserva.estado === EstadoReserva.ACTIVA
                        ? { estado: EstadoReserva.ACEPTADA }
                        : {}),
                },
            });
            if (consumida !== 1) {
                const error = new Error('La reserva del lote cambió mientras se registraba la venta. Revisá la reserva y volvé a intentarlo.');
                (error as any).statusCode = 409;
                throw error;
            }
        }

        return venta;
    }).catch((e) => {
        // Solo traduce el P2002 de `numero`; el resto del manejo (incluida la reversión de la
        // transacción, que ya ocurrió) queda igual.
        throw mapNumeroDuplicado(e, data.numero);
    });

    return newVenta;
}

export function mensajeMonedaReservaDistinta(monedaReserva: string): string {
    return `La venta desde una reserva usa la moneda de la reserva (${monedaReserva}).`;
}

export const MENSAJE_MONEDA_SIN_MONTO =
    'Al cambiar la moneda de la venta indicá también el importe acordado en la nueva moneda: el número anterior no se convierte.';
export const MENSAJE_MONEDA_VENTA_DESDE_RESERVA =
    'La venta proviene de una reserva: su moneda es la pactada en la reserva y no se modifica. No se hicieron cambios.';
export const MENSAJE_MONEDA_CON_FINANCIACION =
    'La venta tiene un plan de pagos: su moneda forma parte de la financiación y no se modifica. No se hicieron cambios.';
export const MENSAJE_MONEDA_CON_DOCUMENTO =
    'La venta tiene un boleto o una escritura cargados: su moneda forma parte de un documento contractual y no se modifica. No se hicieron cambios.';
export const MENSAJE_MONEDA_CAMBIO_CONCURRENTE =
    'La moneda de la venta cambió mientras se preparaba la edición. Actualizá la página y revisá los datos. No se hicieron cambios.';

/**
 * Rectificación de la moneda pactada (AI-067, B2). Se decide con la venta bloqueada: es el mismo lock que
 * toman el alta de planes (que relee la moneda) y la carga de boletos y escrituras (file.service), así que
 * una rectificación y esas operaciones se serializan y la segunda ve a la primera.
 * Permitida solo en una venta directa (sin reserva consumida, que fija la moneda y la seña), sin ningún
 * plan de pagos (vigente o histórico: sin financiación no hay pagos ni recargos) y sin boleto ni
 * escritura operativos. Cambiar la moneda exige el importe en la nueva moneda (`monto` presente): nunca
 * se reinterpreta el número anterior. Reenviar la moneda vigente no es un cambio.
 */
async function validarRectificacionMoneda(
    tx: Prisma.TransactionClient,
    ventaId: number,
    monedaActual: string,
    updateData: PutVentaRequest,
    data: Record<string, unknown>,
): Promise<boolean> {
    if (updateData.moneda === undefined) return false;
    if (updateData.moneda === monedaActual) {
        delete data.moneda;
        return false;
    }
    if (updateData.monto === undefined) {
        const error = new Error(MENSAJE_MONEDA_CAMBIO_CONCURRENTE);
        (error as any).statusCode = 409;
        throw error;
    }
    const [reserva, planes, documentos] = await Promise.all([
        tx.reserva.count({ where: { ventaId } }),
        tx.planPago.count({ where: { ventaId } }),
        tx.archivos.count({ where: { ventaId, tipo: { in: ['BOLETO', 'ESCRITURA'] }, estadoOperativo: 'OPERATIVO' } }),
    ]);
    const motivo =
        reserva > 0 ? MENSAJE_MONEDA_VENTA_DESDE_RESERVA
        : planes > 0 ? MENSAJE_MONEDA_CON_FINANCIACION
        : documentos > 0 ? MENSAJE_MONEDA_CON_DOCUMENTO
        : null;
    if (motivo) {
        const error = new Error(motivo);
        (error as any).statusCode = 409;
        throw error;
    }
    return true;
}

export const MENSAJE_MONTO_CON_PLAN_VIGENTE =
    'No se puede modificar el monto de una venta que tiene un plan de pagos vigente: el plan se armó sobre ese monto.';

/**
 * #399 (decisión aprobada): el monto de una venta no se modifica mientras tenga un plan de pagos
 * vigente, tenga o no pagos y aunque esté totalmente pagado. Se decide con la venta bloqueada, sobre
 * el monto y el plan vigentes. Reenviar el mismo monto no es un cambio: se quita del update y no se
 * rechaza. No se ajustan cuotas ni importes del plan.
 *
 * AI-071: un plan en otra moneda que la venta no se armó sobre su monto (no hay tipo de cambio ni
 * comparación entre ellos), así que no lo bloquea. Es el camino para corregir el monto en ese caso,
 * porque la corrección de monto (monto − seña) no aplica entre monedas distintas.
 */
async function validarCambioDeMonto(
    tx: Prisma.TransactionClient,
    ventaId: number,
    montoActual: Prisma.Decimal,
    monedaVenta: string,
    montoNuevo: unknown,
    data: Record<string, unknown>,
): Promise<void> {
    if (typeof montoNuevo === 'number' && new Prisma.Decimal(montoNuevo).equals(montoActual)) {
        delete data.monto;
        return;
    }
    const planVigente = await tx.planPago.findFirst({
        where: { ventaId, esVigente: true, moneda: monedaVenta as any },
        select: { id: true },
    });
    if (planVigente) {
        const error = new Error(MENSAJE_MONTO_CON_PLAN_VIGENTE);
        (error as any).statusCode = 409;
        throw error;
    }
}

export async function updateVenta(id: number, updateData: PutVentaRequest): Promise<Venta> {
    const ventaActual = await prisma.venta.findUnique({
        where: { id },
        select: { 
            estado: true, 
            estadoCobro: true, 
            loteId: true,
            estadoOperativo: true,
            inmobiliariaId: true,
            fechaEscrituraReal: true,
            fechaCancelacion: true,
            motivoCancelacion: true,
            moneda: true,
        }
    });

    if (!ventaActual) {
        const error = new Error('Venta no encontrada');
        (error as any).statusCode = 404;
        throw error;
    }

    // #397: una venta queda asociada al lote con el que se creó. Trasladarla cambiaría el estado de
    // dos lotes y la trazabilidad de reserva, promoción y pagos; no es una edición.
    if (updateData.loteId !== undefined) {
        const error = new Error('El lote de una venta no se puede modificar');
        (error as any).statusCode = 400;
        throw error;
    }

    if (updateData.estado && updateData.estado !== ventaActual.estado) {
        assertTransicionEstadoValida(ventaActual.estado, updateData.estado as any);
    }

    // AI-067: cambiar la moneda exige el importe acordado en la nueva moneda (no se reinterpreta el número).
    if (updateData.moneda !== undefined && updateData.moneda !== ventaActual.moneda && updateData.monto === undefined) {
        const error = new Error(MENSAJE_MONEDA_SIN_MONTO);
        (error as any).statusCode = 400;
        throw error;
    }

    // Compradores solo editables en estados no-terminales y operativos
    if (updateData.compradores !== undefined) {
        const estadoActual = ventaActual.estado;
        const esTerminal = estadoActual === 'ESCRITURADO' || estadoActual === 'CANCELADA';
        const esEliminado = ventaActual.estadoOperativo === 'ELIMINADO';
        
        if (esTerminal || esEliminado) {
            const error = new Error(`No se puede modificar los compradores: la venta está en estado ${estadoActual}`);
            (error as any).statusCode = 409;
            throw error;
        }
    }

    // Merge DB + payload para validar campos obligatorios según el estado final
    const estadoFinal = updateData.estado || ventaActual.estado;
    const dataValidacion = {
        fechaEscrituraReal: updateData.fechaEscrituraReal
            ? new Date(updateData.fechaEscrituraReal)
            : ventaActual.fechaEscrituraReal,
        fechaCancelacion: updateData.fechaCancelacion
            ? new Date(updateData.fechaCancelacion)
            : ventaActual.fechaCancelacion,
        motivoCancelacion: updateData.motivoCancelacion !== undefined
            ? updateData.motivoCancelacion
            : ventaActual.motivoCancelacion,
    };

    assertCamposObligatoriosPorEstado(estadoFinal as any, dataValidacion as any);

    if (updateData.compradorId) {
        const compradorExists = await prisma.persona.findUnique({
            where: { id: updateData.compradorId },
        });
        if (!compradorExists) {
            const error = new Error('Comprador no encontrado');
            (error as any).statusCode = 404;
            throw error;
        }
    }

    if (updateData.compradores && updateData.compradores.length > 0) {
        for (const c of updateData.compradores) {
            const personaExists = await prisma.persona.findUnique({ where: { id: c.personaId } });
            if (!personaExists) {
                const error = new Error(`Comprador no encontrado (personaId: ${c.personaId})`);
                (error as any).statusCode = 404;
                throw error;
            }
        }
    }

    if (updateData.inmobiliariaId) {
        const inmobiliariaExists = await prisma.inmobiliaria.findUnique({
            where: { id: updateData.inmobiliariaId },
        });
        if (!inmobiliariaExists) {
            const error = new Error('Inmobiliaria no encontrada');
            (error as any).statusCode = 404;
            throw error;
        }
        // D1: reasignar a una inmobiliaria ELIMINADO no; reenviar la actual (aunque esté ELIMINADO) sí
        if (updateData.inmobiliariaId !== ventaActual.inmobiliariaId) {
            assertInmobiliariaOperativa(inmobiliariaExists);
        }
    }

    // `numero` está en el contrato del body (venta.validation.ts) y buildVentaUpdateData lo escribe,
    // pero PutVentaRequest no lo declara: se lee igual que ahí, sin tocar la interfaz.
    const numeroActualizado = (updateData as unknown as Record<string, unknown>).numero;

    try {
        const prismaUpdateData: any = buildVentaUpdateData(updateData);

        // compradores se maneja aparte con set() en la relación implícita
        const compradoresPayload = updateData.compradores;
        if (compradoresPayload && compradoresPayload.length > 0) {
            prismaUpdateData.compradores = {
                set: compradoresPayload.map((c: { personaId: number }) => ({ id: c.personaId })),
            };
            prismaUpdateData.compradorId = compradoresPayload[0].personaId; // legacy sync
        }

        const cambiaMonto = updateData.monto !== undefined;
        const cambiaMoneda = updateData.moneda !== undefined;
        if (updateData.estado !== undefined || cambiaMonto || cambiaMoneda) {
            // Cambio de estado (#395): la transición se validó sobre una lectura previa; acá se
            // confirma con la fila de la venta bloqueada. Si otra transición confirmó antes (p. ej.
            // se escrituró mientras se cancelaba), se revalida desde el estado vigente.
            // Cancelación → lote a DISPONIBLE. R-03.4: cancelar no reactiva la promoción; una
            // heredada activa (datos anteriores a #393) se cierra en la misma transacción. Los
            // efectos sobre el lote ocurren solo si esta transacción la pasa a CANCELADA, y una
            // cancelación repetida no reescribe la fecha ni el motivo originales.
            // Orden de locks: lote (solo en la cancelación, ver loteLock.ts) → venta → promoción.
            // Monto (#399): con la venta bloqueada, si cambia efectivamente y la venta tiene un plan de
            // pagos vigente, 409. Es el mismo lock que toman el alta y el reemplazo de planes: un plan que
            // se crea en paralelo y un cambio de monto se serializan y el segundo ve al primero.
            const esCancelacion = updateData.estado === 'CANCELADA';
            // El lock de la venta es el mismo que toman pagos, recargos y planes (#399, ventaLock.ts):
            // una cancelación y un pago de la misma venta se serializan.
            return prisma.$transaction(async (tx) => {
                if (esCancelacion) await bloquearLote(tx, ventaActual.loteId);
                const bloqueada = await bloquearVenta(tx, id);
                if (!bloqueada) {
                    const error = new Error('Venta no encontrada');
                    (error as any).statusCode = 404;
                    throw error;
                }

                const data = { ...prismaUpdateData };
                if (bloqueada.estadoOperativo === 'ELIMINADO' && cambiaMoneda && updateData.moneda !== bloqueada.moneda) {
                    const error = new Error('La venta está eliminada');
                    (error as any).statusCode = 409;
                    throw error;
                }
                const rectificaMoneda = await validarRectificacionMoneda(tx, id, bloqueada.moneda, updateData, data);
                if (cambiaMonto && !rectificaMoneda) {
                    await validarCambioDeMonto(tx, id, bloqueada.monto, bloqueada.moneda, updateData.monto, data);
                }
                const yaCancelada = esCancelacion && bloqueada.estado === EstadoVenta.CANCELADA;
                if (yaCancelada) {
                    delete data.estado;
                    delete data.fechaCancelacion;
                    delete data.motivoCancelacion;
                } else if (updateData.estado !== undefined && bloqueada.estado !== ventaActual.estado) {
                    assertTransicionEstadoValida(bloqueada.estado, updateData.estado as EstadoVenta);
                }

                const updatedVenta = await tx.venta.update({
                    where: { id },
                    data,
                    include: VENTA_INCLUDE,
                });
                if (esCancelacion && !yaCancelada) {
                    await liberarLoteDeVentaCancelada(tx, ventaActual.loteId, id);
                }
                return updatedVenta;
            }).catch((e) => {
                // El `return` de la transacción devuelve la promesa sin await, así que su rechazo no
                // pasa por el catch de abajo: acá se traduce el P2002 de `numero` igual que en el
                // camino directo. El resto del manejo de este camino queda como estaba.
                throw mapNumeroDuplicado(e, numeroActualizado);
            });
        }

        const updatedVenta = await prisma.venta.update({
            where: { id }, 
            data: prismaUpdateData,
            include: VENTA_INCLUDE,
        });

        return updatedVenta;
    } catch (e: any) {
        if (e.code === 'P2025') {
            const error = new Error('Venta no encontrada');
            (error as any).statusCode = 404;
            throw error;
        }
        // Camino directo (prisma.venta.update). El transaccional traduce el mismo error en su
        // propio .catch, porque su promesa no pasa por acá.
        throw mapNumeroDuplicado(e, numeroActualizado);
    }
}


export async function eliminarVenta(
  id: number,
  user: VentaActor | undefined,
): Promise<Venta> {
    const venta = await prisma.venta.findUnique({ 
      where: { id },
      include: VENTA_INCLUDE,
    });
    
    if (!venta) {
        const error = new Error('Venta no encontrada') as any;
        error.statusCode = 404;
        throw error;
    }

    const actor = requireVentaActor(user);
    if (actor.role === 'INMOBILIARIA') {
        assertVentaOwnership(actor, venta, 'No tienes permiso para eliminar esta venta');
    }

    if (venta.estadoOperativo === 'ELIMINADO') {
        const error = new Error('La venta ya está eliminada.') as any;
        error.statusCode = 409;
        throw error;
    }

    const ventaData = {
        estado: venta.estado,
        estadoCobro: venta.estadoCobro,
        fechaEscrituraReal: venta.fechaEscrituraReal,
        fechaCancelacion: venta.fechaCancelacion,
        motivoCancelacion: venta.motivoCancelacion,
    };

    try {
        assertVentaEliminable(ventaData);
    } catch (err: any) {
        if (!err.statusCode && !err.status) {
            err.statusCode = 409;
        }
        throw err;
    }

    return await prisma.venta.update({
        where: { id },
        data: {
            estadoOperativo: 'ELIMINADO',
            fechaBaja: new Date(),
        },
        include: VENTA_INCLUDE,
    });
}

export async function reactivarVenta(
  id: number,
  user: VentaActor | undefined,
): Promise<Venta> {
    const venta = await prisma.venta.findUnique({ 
      where: { id },
      include: VENTA_INCLUDE,
    });
    
    if (!venta) {
        const error = new Error('Venta no encontrada') as any;
        error.statusCode = 404;
        throw error;
    }

    const actor = requireVentaActor(user);
    if (actor.role === 'INMOBILIARIA') {
        assertVentaOwnership(actor, venta, 'No tienes permiso para reactivar esta venta');
    }

    if (venta.estadoOperativo === 'OPERATIVO') {
        const error = new Error('La venta ya está operativa.') as any;
        error.statusCode = 409;
        throw error;
    }

    return await prisma.venta.update({
        where: { id },
        data: {
            estadoOperativo: 'OPERATIVO',
        },
        include: VENTA_INCLUDE,
    });
}

