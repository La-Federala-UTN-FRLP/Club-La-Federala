// src/services/pago.service.ts
import prisma from '../config/prisma';
import type { Moneda, Prisma } from '../generated/prisma';
import {
  calcularMontoFinanciado,
  calcularMontoTotalExigible,
  calcularSaldoPendiente,
  determinarEstadoCuota,
  estaCuotaVencida,
  igualesImportes,
  obtenerPrimeraCuotaPendiente,
  sumarImportes,
} from '../domain/pagoState/pagoState.rules';
import {
  PLAN_INCLUDE,
  VENTA_INCLUDE_PAGOS,
  roundMoney2,
  toNum,
  type PagoUserContext,
  assertVentaAdmitePlanes,
  calcularEstadoCobroVenta,
  conConflictoDeUnicidad,
  evaluarBaseFinanciacion,
  assertFinanciacionSinRevision,
  MENSAJE_FINANCIACION_REQUIERE_REVISION,
  planVigenteUnico,
  senaImputable,
} from './pago.shared';
import { motivoNoCorregibleMonto } from './pagoCorreccionMonto.service';
import { bloquearVenta } from './ventaLock';
import { calcularSaldoPendienteRealPlan } from './pagoPlanReemplazo.service';

type PagoConCuotaHistorica = Prisma.PagoRegistradoGetPayload<{
  include: {
    cuota: {
      select: {
        id: true;
        numeroCuota: true;
        tipoCuota: true;
        planPagoId: true;
        planPago: { select: { id: true; nombre: true; version: true } };
      };
    };
  };
}>;

/** Cuota del cronograma con montos numéricos y vencida calculada (plan vigente o histórico). */
function normalizarCuotaPlanPagoContext(
  c: {
    id: number;
    planPagoId: number;
    numeroCuota: number;
    tipoCuota: string;
    fechaVencimiento: Date;
    montoOriginal: Prisma.Decimal | number;
    montoRecargoManual: Prisma.Decimal | number;
    montoTotalExigible: Prisma.Decimal | number;
    montoPagado: Prisma.Decimal | number;
    saldoPendiente: Prisma.Decimal | number;
    estadoCuota: string;
    descripcion?: string | null;
    fechaPagoCompleto?: Date | null;
    observacion?: string | null;
    motivoRecargo?: string | null;
    recargoAplicadoBy?: string | null;
    fechaAplicacionRecargo?: Date | null;
    createdAt?: Date;
    updateAt?: Date | null;
  },
  ahora: Date
) {
  const saldo = toNum(c.saldoPendiente);
  return {
    ...c,
    montoOriginal: toNum(c.montoOriginal),
    montoRecargoManual: toNum(c.montoRecargoManual),
    montoTotalExigible: toNum(c.montoTotalExigible),
    montoPagado: toNum(c.montoPagado),
    saldoPendiente: saldo,
    estaVencida: estaCuotaVencida(c.fechaVencimiento, saldo, ahora),
  };
}

/**
 * Contexto de pagos de la venta (consulta). Revisión de #434:
 * - Una sola instantánea: todas las lecturas corren en una transacción REPEATABLE READ de solo lectura,
 *   así la respuesta corresponde a un único estado confirmado aunque una corrección de monto, un
 *   reemplazo o un pago confirmen en el medio (antes eran consultas sueltas: podía combinar el monto
 *   anterior con el plan nuevo o mostrar el plan reemplazado como vigente e histórico a la vez). No toma
 *   locks de escritura ni cambia el aislamiento global; las escrituras siguen decidiendo con la venta
 *   bloqueada.
 * - Con más de un plan vigente no se elige ninguno: `planVigente` es null, el historial lista todas las
 *   versiones (las vigentes con `esVigente: true`), no hay cuotas operables y el resumen no presenta un
 *   saldo (`saldoPendienteTotal` y `montoTotalPlanificado` en null). La causa la informa la planificación.
 */
export async function getPagosContextByVentaId(ventaId: number) {
  return prisma.$transaction(
    async (tx) => {
      await tx.$executeRaw`SET TRANSACTION READ ONLY`;
      return armarContextoPagos(tx, ventaId);
    },
    { isolationLevel: 'RepeatableRead' }
  );
}

async function armarContextoPagos(db: Prisma.TransactionClient, ventaId: number) {
  const venta = await db.venta.findUnique({
    where: { id: ventaId },
    include: VENTA_INCLUDE_PAGOS,
  });

  if (!venta) {
    const error = new Error('Venta no encontrada') as any;
    error.statusCode = 404;
    throw error;
  }

  if (venta.estadoOperativo === 'ELIMINADO') {
    const error = new Error('La venta está eliminada') as any;
    error.statusCode = 409;
    throw error;
  }

  const ahora = new Date();

  const vigentes = await db.planPago.findMany({
    where: { ventaId, esVigente: true },
    orderBy: { version: 'desc' },
    include: PLAN_INCLUDE,
  });
  // Más de un plan vigente: ninguno se presenta como el vigente (revisión de #434).
  const vigenteAmbiguo = vigentes.length > 1;
  const planVigente = vigenteAmbiguo ? null : (vigentes[0] ?? null);

  const cuotas = planVigente?.cuotas ?? [];
  const pagos = (await db.pagoRegistrado.findMany({
    where: { ventaId },
    orderBy: { fechaPago: 'desc' },
    include: {
      cuota: {
        select: {
          id: true,
          numeroCuota: true,
          tipoCuota: true,
          planPagoId: true,
          planPago: { select: { id: true, nombre: true, version: true } },
        },
      },
    },
  })) as PagoConCuotaHistorica[];

  const planesHistoricosRaw = await db.planPago.findMany({
    where: vigenteAmbiguo ? { ventaId } : { ventaId, esVigente: false },
    orderBy: { version: 'desc' },
    include: PLAN_INCLUDE,
  });

  const planesHistoricos = planesHistoricosRaw.map((ph) => ({
    id: ph.id,
    nombre: ph.nombre,
    estadoPlan: ph.estadoPlan,
    tipoFinanciacion: ph.tipoFinanciacion,
    moneda: ph.moneda,
    cantidadCuotas: ph.cantidadCuotas,
    montoTotalPlanificado: toNum(ph.montoTotalPlanificado),
    montoFinanciado: toNum(ph.montoFinanciado),
    montoAnticipo: toNum(ph.montoAnticipo),
    fechaInicio: ph.fechaInicio,
    version: ph.version,
    esVigente: ph.esVigente,
    descripcion: ph.descripcion,
    observaciones: ph.observaciones,
    createdAt: ph.createdAt,
    createdBy: ph.createdBy,
    // AI-063: null en versiones anteriores a la trazabilidad (el frontend lo informa como histórico).
    origen: ph.origen,
    motivo: ph.motivo,
    // Un plan no vigente solo se modifica al cerrarlo (REEMPLAZADO/CANCELADO): es la fecha de ese cierre.
    updateAt: ph.updateAt,
    cuotas: ph.cuotas.map((c) => normalizarCuotaPlanPagoContext(c, ahora)),
  }));

  let saldoPendienteTotal: number | null = 0;
  let cuotasPagas = 0;
  let cuotasPendientes = 0;
  let cuotasVencidas = 0;

  // Pagos imputados a cuotas (historial persistido). La seña de la reserva se suma aparte como pago previo.
  const sumPagosRegistrados = pagos.reduce((acc, p) => acc + toNum(p.monto), 0);

  const reservaOrigen = venta.reservaConsumo;
  const montoSena =
    reservaOrigen?.sena != null && toNum(reservaOrigen.sena) > 0
      ? roundMoney2(toNum(reservaOrigen.sena))
      : 0;

  let sumSaldoCuotasPlanVigente = 0;
  for (const cuota of cuotas) {
    const saldo = toNum(cuota.saldoPendiente);
    sumSaldoCuotasPlanVigente += saldo;

    if (cuota.estadoCuota === 'PAGA') {
      cuotasPagas++;
    } else {
      cuotasPendientes++;
      if (estaCuotaVencida(cuota.fechaVencimiento, saldo, ahora)) {
        cuotasVencidas++;
      }
    }
  }

  // AI-071: el resumen (pagado, planificado, saldo) está en la moneda del plan vigente, o en la de la
  // venta si no hay plan. La seña tiene su propia moneda (AI-080) y solo interviene si es imputable
  // (`senaImputable`); si no, figura aparte en el historial, con su moneda.
  const monedaResumen = planVigente?.moneda ?? venta.moneda;
  const senaDelPlan = senaImputable(venta, reservaOrigen, monedaResumen);
  const montoSenaImputable = senaDelPlan != null ? toNum(senaDelPlan) : 0;
  const montoTotalPagado = roundMoney2(sumPagosRegistrados + montoSenaImputable);
  const montoVentaNum = toNum(venta.monto);

  if (vigenteAmbiguo) {
    // Sin un plan vigente único no hay saldo confirmado: no se elige uno ni se suman.
    saldoPendienteTotal = null;
  } else if (planVigente && senaDelPlan == null) {
    // Plan o seña en otra moneda: el saldo es el de las cuotas; no se compara con el monto ni con la seña.
    saldoPendienteTotal = roundMoney2(sumSaldoCuotasPlanVigente);
  } else if (planVigente) {
    const planTotal = toNum(planVigente.montoTotalPlanificado);
    const cierraNetoConSeña = igualesImportes(sumarImportes(planTotal, montoSenaImputable), montoVentaNum);
    // Solo un plan inicial (versión 1) pudo armarse sobre el monto bruto: un reemplazo refinancia el
    // saldo real del plan anterior y nunca incluye la seña, aunque su total coincida con el monto de la
    // venta (por ejemplo, por recargos). Ver AI-063.
    const planLegacyBrutoConSeña =
      planVigente.version === 1 &&
      montoSenaImputable > 0 &&
      igualesImportes(planTotal, montoVentaNum);
    if (cierraNetoConSeña) {
      // Plan armado sobre venta − seña (I8 2B) o sin seña: el cronograma ya no incluye la seña.
      saldoPendienteTotal = roundMoney2(sumSaldoCuotasPlanVigente);
    } else if (planLegacyBrutoConSeña) {
      // Plan histórico: total del plan = monto bruto de venta con seña aparte (I8 2A).
      saldoPendienteTotal = roundMoney2(Math.max(0, sumSaldoCuotasPlanVigente - montoSenaImputable));
    } else {
      // Reemplazo u otros: base distinta al monto de venta; no restar la seña otra vez.
      saldoPendienteTotal = roundMoney2(sumSaldoCuotasPlanVigente);
    }
  } else {
    saldoPendienteTotal = roundMoney2(
      Math.max(0, montoVentaNum - sumPagosRegistrados - montoSenaImputable)
    );
  }

  const cuotasNormalizadas = cuotas.map((c) => normalizarCuotaPlanPagoContext(c, ahora));

  const planVigenteId = planVigente?.id ?? null;

  const pagosNormalizados = pagos.map((p) => {
    const { cuota, ...pagoSinCuota } = p;
    const planCuota = cuota?.planPago;
    const planPagoIdHist = planCuota?.id ?? p.planPagoId;
    const planVersionHist = planCuota?.version ?? null;
    const planNombreHist = planCuota?.nombre ?? null;

    let referenciaCuotaUi = '—';
    if (cuota) {
      const tipo = String(cuota.tipoCuota ?? '');
      const base =
        tipo.length > 0
          ? `Cuota ${cuota.numeroCuota} · ${tipo}`
          : `Cuota ${cuota.numeroCuota}`;
      const esOtroPlan =
        planVigenteId != null &&
        planPagoIdHist != null &&
        planPagoIdHist !== planVigenteId;
      referenciaCuotaUi =
        esOtroPlan && planVersionHist != null ? `${base} (v${planVersionHist})` : base;
    }

    return {
      ...pagoSinCuota,
      monto: toNum(p.monto),
      cuotaHistorica: cuota
        ? {
            cuotaId: cuota.id,
            numeroCuota: cuota.numeroCuota,
            tipoCuota: cuota.tipoCuota,
            planPagoId: planPagoIdHist,
            planVersion: planVersionHist,
            planNombre: planNombreHist,
          }
        : null,
      referenciaCuotaUi,
    };
  });

  /** Entrada solo en DTO: seña pagada en la reserva (fechaReserva = única fecha disponible en el modelo). */
  const pagosConSenia =
    montoSena > 0 && reservaOrigen
      ? [
          {
            id: `sena-reserva-${reservaOrigen.id}`,
            ventaId: venta.id,
            fechaPago: reservaOrigen.fechaReserva,
            monto: montoSena,
            // AI-080: la seña tiene su propia moneda; puede no ser la de la venta ni la del plan.
            moneda: reservaOrigen.monedaSena,
            medioPago: 'OTRO' as const,
            referencia: null as string | null,
            observacion: null as string | null,
            registradoBy: null as string | null,
            createdAt: reservaOrigen.fechaReserva,
            cuotaHistorica: null,
            referenciaCuotaUi: 'Seña — pago previo por reserva',
            esPagoPrevioReserva: true,
          },
        ]
      : [];

  const pagosHistorialOrdenados = [...pagosNormalizados, ...pagosConSenia].sort(
    (a, b) => new Date(b.fechaPago).getTime() - new Date(a.fechaPago).getTime()
  );

  // Base de un plan en la moneda de la venta (la que propone el alta); null si la seña está en otra.
  const senaParaPlanificar = senaImputable(venta, reservaOrigen);

  // Visión global de la venta: planificado = pagado (incl. seña) + saldo pendiente coherente.
  const montoTotalPlanificadoResumen = saldoPendienteTotal == null ? null : roundMoney2(montoTotalPagado + saldoPendienteTotal);

  // Importe que refinanciaría un reemplazo, con la misma fórmula que valida el servidor (AI-063). En
  // un plan heredado con la seña incluida puede diferir de `resumen.saldoPendienteTotal`: el frontend
  // no ofrece el reemplazo en ese caso, porque cuál de los dos es correcto depende de #315.
  const saldoReemplazo = planVigente ? await calcularSaldoPendienteRealPlan(planVigente.id, db) : null;
  // Misma evaluación que bloquea el reemplazo en el servidor: si el plan inicial no coincide con
  // monto − seña, el saldo a refinanciar no es determinable y el frontend muestra el aviso.
  const baseFinanciacion = await evaluarBaseFinanciacion(db, ventaId, venta.monto, venta.moneda);
  const pagosPlanVigente = planVigente
    ? roundMoney2(pagos.filter((p) => p.planPagoId === planVigente.id).reduce((acc, p) => acc + toNum(p.monto), 0))
    : null;
  const recargosPlanVigente = planVigente
    ? roundMoney2(cuotas.reduce((acc, c) => acc + toNum(c.montoRecargoManual), 0))
    : null;
  // Elegibilidad calculada por el servidor con las mismas reglas que deciden las operaciones (el
  // frontend no repite fórmulas). Con la financiación en revisión no se habilita ninguna escritura.
  const motivoSinCorreccionMonto = !baseFinanciacion.coherente
    ? MENSAJE_FINANCIACION_REQUIERE_REVISION
    : await motivoNoCorregibleMonto(db, ventaId, venta);
  const correccionesMontoRaw = await db.correccionMontoVenta.findMany({
    where: { ventaId },
    orderBy: { versionNueva: 'asc' },
    include: {
      planAnterior: { select: { id: true } },
      planNuevo: { select: { id: true, motivo: true, createdBy: true, createdAt: true } },
    },
  });
  const correccionesMonto = correccionesMontoRaw.map((c) => ({
    id: c.id,
    montoAnterior: toNum(c.montoAnterior),
    montoNuevo: toNum(c.montoNuevo),
    senaConsiderada: toNum(c.senaConsiderada),
    moneda: c.moneda,
    versionAnterior: c.versionAnterior,
    versionNueva: c.versionNueva,
    planAnteriorId: c.planAnterior.id,
    planNuevoId: c.planNuevo.id,
    // Motivo, responsable y fecha son los de la versión que creó la corrección (no se duplican).
    motivo: c.planNuevo.motivo,
    createdBy: c.planNuevo.createdBy,
    createdAt: c.planNuevo.createdAt,
  }));

  return {
    venta: {
      id: venta.id,
      numero: venta.numero,
      fechaVenta: venta.fechaVenta,
      monto: toNum(venta.monto),
      // Moneda pactada de la venta (AI-067): la de su monto. El plan (AI-071) y la seña (AI-080) tienen la suya.
      moneda: venta.moneda,
      estado: venta.estado,
      estadoCobro: venta.estadoCobro,
      lote: venta.lote,
      comprador: venta.comprador,
      compradores: venta.compradores,
      inmobiliaria: venta.inmobiliaria,
    },
    planVigente: planVigente ? {
      id: planVigente.id,
      nombre: planVigente.nombre,
      estadoPlan: planVigente.estadoPlan,
      tipoFinanciacion: planVigente.tipoFinanciacion,
      moneda: planVigente.moneda,
      cantidadCuotas: planVigente.cantidadCuotas,
      montoTotalPlanificado: toNum(planVigente.montoTotalPlanificado),
      montoFinanciado: toNum(planVigente.montoFinanciado),
      montoAnticipo: toNum(planVigente.montoAnticipo),
      fechaInicio: planVigente.fechaInicio,
      version: planVigente.version,
      descripcion: planVigente.descripcion,
      observaciones: planVigente.observaciones,
      createdAt: planVigente.createdAt,
      createdBy: planVigente.createdBy,
      origen: planVigente.origen,
      motivo: planVigente.motivo,
    } : null,
    cuotas: cuotasNormalizadas,
    pagos: pagosHistorialOrdenados,
    planesHistoricos,
    resumen: {
      montoTotalPlanificado: montoTotalPlanificadoResumen,
      montoTotalPagado,
      saldoPendienteTotal,
      cantidadCuotas: cuotas.length,
      cuotasPagas,
      cuotasPendientes,
      cuotasVencidas,
    },
    planificacion: {
      montoVenta: montoVentaNum,
      montoSenaReserva: montoSena,
      // Moneda de la seña (AI-080); null si la venta no tiene seña.
      monedaSenaReserva: montoSena > 0 && reservaOrigen ? reservaOrigen.monedaSena : null,
      // null: la seña está en otra moneda que la venta, no se descuenta y el plan no se controla.
      saldoAPlanificar:
        senaParaPlanificar != null ? roundMoney2(Math.max(0, montoVentaNum - toNum(senaParaPlanificar))) : null,
      saldoReemplazo,
      pagosPlanVigente,
      recargosPlanVigente,
      requiereRevision: !baseFinanciacion.coherente,
      causaRevision: baseFinanciacion.causa,
      montoPlanInicial: baseFinanciacion.montoPlanInicial,
      // Reemplazo: con pagos registrados en la venta solo se admite una refinanciación.
      origenesReemplazo: pagos.length > 0 ? ['REFINANCIACION'] : ['CORRECCION', 'REFINANCIACION'],
      correccionMonto: {
        habilitada: motivoSinCorreccionMonto == null,
        motivoNoHabilitada: motivoSinCorreccionMonto,
      },
    },
    correccionesMonto,
  };
}

interface CreatePlanPayload {
  nombre: string;
  tipoFinanciacion: string;
  /** Opcional (AI-071): moneda propia del plan; si no viene, la de la venta. */
  moneda?: string;
  cantidadCuotas: number;
  montoTotalPlanificado: number;
  fechaInicio: string;
  cuotas: {
    numeroCuota: number;
    tipoCuota: string;
    fechaVencimiento: string;
    montoOriginal: number;
    descripcion?: string;
  }[];
  descripcion?: string;
  montoAnticipo?: number;
  observaciones?: string;
}

export const MENSAJE_MONEDA_VENTA_CAMBIO =
  'La moneda de la venta cambió mientras se creaba el plan. Actualizá la página y volvé a armar el cronograma. No se hicieron cambios.';

/**
 * Alta del plan inicial. Moneda (AI-071, reemplaza la herencia obligatoria de AI-067): el plan tiene
 * moneda propia, elegida al crearlo (por defecto, la de la venta). Cuotas, pagos y recargos van en la
 * moneda del plan. Si la venta, el plan y la seña (AI-080) comparten moneda, el total es exactamente
 * monto − seña (#401); si no (`senaImputable` null), no hay tipo de cambio para comparar y el total no se controla contra la venta (sí el cronograma
 * contra el total, en el esquema). Nunca se convierte entre monedas.
 */
export async function createPlanPagoInicial(
  ventaId: number,
  payload: CreatePlanPayload,
  user?: PagoUserContext
) {
  const venta = await prisma.venta.findUnique({
    where: { id: ventaId },
    select: {
      id: true,
      estado: true,
      estadoOperativo: true,
      monto: true,
      moneda: true,
      reservaConsumo: { select: { sena: true, monedaSena: true } },
    },
  });

  if (!venta) {
    const error = new Error('Venta no encontrada') as any;
    error.statusCode = 404;
    throw error;
  }

  if (venta.estadoOperativo === 'ELIMINADO') {
    const error = new Error('La venta está eliminada') as any;
    error.statusCode = 409;
    throw error;
  }
  assertVentaAdmitePlanes(venta);

  // El contrato HTTP la valida como ARS o USD (Zod, `createPlanPagoSchema`).
  const monedaPlan = (payload.moneda ?? venta.moneda) as Moneda;

  const montoVenta = toNum(venta.monto);
  const sena = senaImputable(venta, venta.reservaConsumo, monedaPlan);
  const montoSena = sena != null ? toNum(sena) : 0;

  if (montoSena > montoVenta) {
    const error = new Error(
      'La seña de la reserva no puede superar el monto de la venta'
    ) as Error & { statusCode?: number };
    error.statusCode = 400;
    throw error;
  }

  // #401 (AI-064): el capital del plan inicial es exactamente venta − seña, sin tolerancia. Solo con el
  // plan y la seña en la moneda de la venta (AI-071, AI-080): si no, no hay base comparable (null).
  const saldoAPlanificar = sena != null ? sumarImportes(montoVenta, -montoSena) : null;
  if (saldoAPlanificar != null && !igualesImportes(payload.montoTotalPlanificado, saldoAPlanificar)) {
    const error = new Error(
      montoSena > 0
        ? `El monto total del plan debe coincidir con el saldo a planificar (${saldoAPlanificar.toFixed(2)} = venta − seña)`
        : `El monto total del plan debe coincidir con el monto de la venta (${montoVenta.toFixed(2)})`
    ) as Error & { statusCode?: number };
    error.statusCode = 400;
    throw error;
  }

  const planExistente = await prisma.planPago.findFirst({
    where: { ventaId, esVigente: true },
    select: { id: true },
  });

  if (planExistente) {
    const error = new Error('La venta ya tiene un plan de pago vigente') as any;
    error.statusCode = 409;
    throw error;
  }

  const anticipo = payload.montoAnticipo ?? 0;
  const montoFinanciado = calcularMontoFinanciado(payload.montoTotalPlanificado, anticipo);
  const createdBy = user?.email ?? null;

  const result = await conConflictoDeUnicidad('La venta ya tiene un plan de pago vigente', () => prisma.$transaction(async (tx) => {
    // #399: con la venta bloqueada (ver ventaLock.ts) se repiten los controles sobre datos vigentes.
    // Dos altas simultáneas se serializan: la segunda ve el plan de la primera y responde 409 sin
    // escribir. Si el monto de la venta o la seña cambiaron desde la lectura previa, el cronograma
    // recibido ya no corresponde al saldo a planificar: 409, sin crear el plan.
    const ventaBloqueada = await bloquearVenta(tx, ventaId);
    if (!ventaBloqueada) {
      const error = new Error('Venta no encontrada') as any;
      error.statusCode = 404;
      throw error;
    }
    if (ventaBloqueada.estadoOperativo === 'ELIMINADO') {
      const error = new Error('La venta está eliminada') as any;
      error.statusCode = 409;
      throw error;
    }
    // Una cancelación confirmada mientras se esperaba el lock también impide crear el plan.
    assertVentaAdmitePlanes(ventaBloqueada);

    const planVigente = await tx.planPago.findFirst({
      where: { ventaId, esVigente: true },
      select: { id: true },
    });
    if (planVigente) {
      const error = new Error('La venta ya tiene un plan de pago vigente') as any;
      error.statusCode = 409;
      throw error;
    }
    // Revisión de #434: sin plan vigente pero con versiones anteriores (por ejemplo, una cadena sin la
    // versión 1), el alta no crea la versión faltante: la financiación requiere revisión. Sin planes,
    // la regla no objeta nada.
    await assertFinanciacionSinRevision(tx, ventaId, ventaBloqueada.monto, ventaBloqueada.moneda);

    // AI-071: si la moneda de la venta se rectificó después de la lectura previa, el cronograma se armó
    // con otra relación entre las monedas (o con un plan sin moneda explícita en la anterior): 409, sin
    // crear. Con la moneda leída igual, la decisión de comparar o no el total sigue valiendo.
    if (ventaBloqueada.moneda !== venta.moneda) {
      const error = new Error(MENSAJE_MONEDA_VENTA_CAMBIO) as any;
      error.statusCode = 409;
      throw error;
    }

    // Con el plan en otra moneda no hay base que releer: la seña no interviene, cualquiera sea.
    if (monedaPlan === venta.moneda) {
      const reservaVigente = await tx.reserva.findUnique({ where: { ventaId }, select: { sena: true, monedaSena: true } });
      const senaVigente = senaImputable(venta, reservaVigente, monedaPlan);
      const baseVigente = senaVigente != null ? sumarImportes(toNum(ventaBloqueada.monto), -toNum(senaVigente)) : null;
      const sinCambios =
        baseVigente == null || saldoAPlanificar == null
          ? baseVigente === saldoAPlanificar
          : igualesImportes(baseVigente, saldoAPlanificar);
      if (!sinCambios) {
        const error = new Error(MENSAJE_MONTO_VENTA_CAMBIO) as any;
        error.statusCode = 409;
        throw error;
      }
    }

    const plan = await tx.planPago.create({
      data: {
        ventaId,
        nombre: payload.nombre,
        estadoPlan: 'VIGENTE',
        tipoFinanciacion: payload.tipoFinanciacion as any,
        moneda: monedaPlan,
        cantidadCuotas: payload.cantidadCuotas,
        montoTotalPlanificado: payload.montoTotalPlanificado,
        montoFinanciado,
        montoAnticipo: anticipo,
        fechaInicio: new Date(payload.fechaInicio),
        version: 1,
        esVigente: true,
        descripcion: payload.descripcion ?? null,
        observaciones: payload.observaciones ?? null,
        createdBy,
        // AI-063: la alta inicial la marca el servidor; no lleva motivo.
        origen: 'INICIAL',
      },
    });

    const cuotasData = payload.cuotas.map((c) => ({
      planPagoId: plan.id,
      numeroCuota: c.numeroCuota,
      tipoCuota: c.tipoCuota as any,
      fechaVencimiento: new Date(c.fechaVencimiento),
      montoOriginal: c.montoOriginal,
      montoRecargoManual: 0,
      montoTotalExigible: c.montoOriginal,
      montoPagado: 0,
      saldoPendiente: c.montoOriginal,
      estadoCuota: 'PENDIENTE' as const,
      descripcion: c.descripcion ?? null,
    }));

    await tx.cuotaPlanPago.createMany({ data: cuotasData });

    return tx.planPago.findUnique({
      where: { id: plan.id },
      include: PLAN_INCLUDE,
    });
  }));

  return result;
}

const MENSAJE_VENTA_CANCELADA_SIN_PAGOS = 'No se pueden registrar pagos ni recargos sobre una venta cancelada';
/**
 * Una venta eliminada o cancelada no admite pagos ni recargos (409). PAG-28: los pagos ya
 * registrados de una venta cancelada se conservan; solo se impide registrar nuevos.
 */
function assertVentaAdmitePagos(venta: { estado: string; estadoOperativo: string }): void {
  if (venta.estadoOperativo === 'ELIMINADO') {
    const error = new Error('La venta está eliminada') as any;
    error.statusCode = 409;
    throw error;
  }
  if (venta.estado === 'CANCELADA') {
    const error = new Error(MENSAJE_VENTA_CANCELADA_SIN_PAGOS) as any;
    error.statusCode = 409;
    throw error;
  }
}

export const MENSAJE_PLAN_REEMPLAZADO_PAGO =
  'El plan de pagos fue reemplazado mientras se registraba el pago. El pago no se registró: actualizá la página y revisá el plan vigente.';
export const MENSAJE_PLAN_REEMPLAZADO_RECARGO =
  'El plan de pagos fue reemplazado mientras se aplicaba el recargo. El recargo no se aplicó: actualizá la página y revisá el plan vigente.';
export const MENSAJE_MONTO_VENTA_CAMBIO =
  'El monto de la venta o la seña de la reserva cambiaron mientras se creaba el plan. Actualizá la página y volvé a intentarlo.';

/**
 * Primer paso de la transacción de un pago o un recargo (bug QA 22, #399): bloquea la venta (ver
 * ventaLock.ts) y relee, con el lock tomado, el estado de la venta, el plan vigente y la cuota.
 * - Pagos, recargos, alta y reemplazo de plan de una misma venta se serializan en la venta. Dos pagos
 *   (o un pago y un recargo) sobre la misma cuota: el segundo espera al primero y calcula montoPagado
 *   y saldo sobre los valores ya actualizados, sin lost update.
 * - Si una cancelación (o baja) confirmó antes, responde 409; si llega después, espera al pago.
 * - Si el plan se reemplazó después de la validación previa, la cuota ya no pertenece al plan
 *   vigente: responde 409 sin registrar nada. El pago no se traslada a una cuota del plan nuevo.
 * Orden de locks: venta → cuota (la escritura de la cuota). Antes era cuota → venta; ningún camino
 * toma ahora la venta después de una cuota.
 */
async function releerCuotaDelPlanVigente(
  tx: Prisma.TransactionClient,
  ventaId: number,
  cuotaId: number,
  mensajePlanReemplazado: string
) {
  const venta = await bloquearVenta(tx, ventaId);
  if (!venta) {
    const error = new Error('Venta no encontrada') as any;
    error.statusCode = 404;
    throw error;
  }
  assertVentaAdmitePagos(venta);
  // M3 (AI-063): sin una base de financiación coherente no se registran pagos ni recargos.
  await assertFinanciacionSinRevision(tx, ventaId, venta.monto, venta.moneda);

  const plan = await planVigenteUnico(tx, ventaId, { include: PLAN_INCLUDE });
  if (!plan) {
    const error = new Error('La venta no tiene un plan de pago vigente') as any;
    error.statusCode = 409;
    throw error;
  }

  const cuota = plan.cuotas.find((c) => c.id === cuotaId);
  if (!cuota) {
    // La validación previa la encontró en el plan vigente: entre tanto, el plan se reemplazó.
    const error = new Error(mensajePlanReemplazado) as any;
    error.statusCode = 409;
    throw error;
  }
  if (toNum(cuota.saldoPendiente) <= 0 || cuota.estadoCuota === 'PAGA') {
    const error = new Error('La cuota ya está paga o no tiene saldo pendiente') as any;
    error.statusCode = 409;
    throw error;
  }
  return { plan, cuota };
}

interface RegistrarPagoPayload {
  cuotaId: number;
  fechaPago: string;
  monto: number;
  medioPago: string;
  referencia?: string;
  observacion?: string;
}

export async function registrarPagoEnVenta(
  ventaId: number,
  payload: RegistrarPagoPayload,
  user?: PagoUserContext
) {
  const venta = await prisma.venta.findUnique({
    where: { id: ventaId },
    select: { id: true, estado: true, estadoOperativo: true },
  });

  if (!venta) {
    const error = new Error('Venta no encontrada') as any;
    error.statusCode = 404;
    throw error;
  }

  assertVentaAdmitePagos(venta);

  const plan = await planVigenteUnico(prisma, ventaId, { include: PLAN_INCLUDE });

  if (!plan) {
    const error = new Error('La venta no tiene un plan de pago vigente') as any;
    error.statusCode = 409;
    throw error;
  }

  const cuota = await prisma.cuotaPlanPago.findUnique({
    where: { id: payload.cuotaId },
  });

  if (!cuota) {
    const error = new Error('Cuota no encontrada') as any;
    error.statusCode = 404;
    throw error;
  }

  if (cuota.planPagoId !== plan.id) {
    const error = new Error('La cuota indicada no pertenece al plan vigente de la venta') as any;
    error.statusCode = 409;
    throw error;
  }

  const saldoPendiente = toNum(cuota.saldoPendiente);
  if (saldoPendiente <= 0 || cuota.estadoCuota === 'PAGA') {
    const error = new Error('La cuota ya está paga o no tiene saldo pendiente') as any;
    error.statusCode = 409;
    throw error;
  }

  const cuotasParaEvaluacion = plan.cuotas.map((c) => ({
    numeroCuota: c.numeroCuota,
    fechaVencimiento: c.fechaVencimiento,
    saldoPendiente: toNum(c.saldoPendiente),
  }));
  const primeraPendiente = obtenerPrimeraCuotaPendiente(cuotasParaEvaluacion);
  if (!primeraPendiente) {
    const error = new Error('No hay cuotas pendientes de pago') as any;
    error.statusCode = 409;
    throw error;
  }
  const cuotaHabilitada = plan.cuotas.find((c) => c.numeroCuota === primeraPendiente.numeroCuota);
  if (!cuotaHabilitada || cuotaHabilitada.id !== payload.cuotaId) {
    const error = new Error('Solo puede registrarse pago sobre la primera cuota con saldo pendiente') as any;
    error.statusCode = 409;
    throw error;
  }

  if (payload.monto > saldoPendiente) {
    const error = new Error('El monto del pago supera el saldo pendiente de la cuota') as any;
    error.statusCode = 409;
    throw error;
  }

  const registradoBy = user?.email ?? null;

  const result = await prisma.$transaction(async (tx) => {
    // Bug QA 22 y #399: venta bloqueada; plan, cuota y saldo releídos (no la lectura previa).
    const { plan: planVigente, cuota: cuotaBloqueada } = await releerCuotaDelPlanVigente(
      tx,
      ventaId,
      cuota.id,
      MENSAJE_PLAN_REEMPLAZADO_PAGO
    );
    const primeraPendienteVigente = obtenerPrimeraCuotaPendiente(
      planVigente.cuotas.map((c) => ({
        numeroCuota: c.numeroCuota,
        fechaVencimiento: c.fechaVencimiento,
        saldoPendiente: toNum(c.saldoPendiente),
      }))
    );
    if (primeraPendienteVigente?.numeroCuota !== cuotaBloqueada.numeroCuota) {
      const error = new Error('Solo puede registrarse pago sobre la primera cuota con saldo pendiente') as any;
      error.statusCode = 409;
      throw error;
    }
    if (payload.monto > toNum(cuotaBloqueada.saldoPendiente)) {
      const error = new Error('El monto del pago supera el saldo pendiente de la cuota') as any;
      error.statusCode = 409;
      throw error;
    }

    const pagoCreado = await tx.pagoRegistrado.create({
      data: {
        ventaId,
        planPagoId: planVigente.id,
        cuotaId: cuota.id,
        fechaPago: new Date(payload.fechaPago),
        monto: payload.monto,
        medioPago: payload.medioPago as any,
        referencia: payload.referencia ?? null,
        observacion: payload.observacion ?? null,
        registradoBy,
      },
    });

    // #401: pagado y saldo en aritmética exacta de importes; con `number` directo, un pago que completa
    // la cuota podía dejar un saldo de 1e-12 y la cuota en PAGO_PARCIAL con saldo persistido 0,00.
    const nuevoMontoPagado = sumarImportes(toNum(cuotaBloqueada.montoPagado), payload.monto);
    const nuevoSaldoPendiente = calcularSaldoPendiente(toNum(cuotaBloqueada.montoTotalExigible), nuevoMontoPagado);
    const nuevoEstadoCuota = determinarEstadoCuota(nuevoMontoPagado, nuevoSaldoPendiente);
    const fechaPagoCompleto = nuevoSaldoPendiente <= 0 ? new Date(payload.fechaPago) : null;

    const cuotaActualizada = await tx.cuotaPlanPago.update({
      where: { id: cuota.id },
      data: {
        montoPagado: nuevoMontoPagado,
        saldoPendiente: nuevoSaldoPendiente,
        estadoCuota: nuevoEstadoCuota,
        fechaPagoCompleto,
        updateAt: new Date(),
      },
    });

    const cuotasActualizadas = await tx.cuotaPlanPago.findMany({
      where: { planPagoId: planVigente.id },
      orderBy: { numeroCuota: 'asc' },
    });

    let montoTotalPagado = 0;
    let saldoPendienteTotal = 0;
    let cuotasPagas = 0;
    let cuotasPendientes = 0;
    let cuotasVencidas = 0;
    const ahora = new Date();

    for (const c of cuotasActualizadas) {
      const saldo = toNum(c.saldoPendiente);
      montoTotalPagado = sumarImportes(montoTotalPagado, toNum(c.montoPagado));
      saldoPendienteTotal = sumarImportes(saldoPendienteTotal, saldo);

      if (c.estadoCuota === 'PAGA') {
        cuotasPagas++;
      } else {
        cuotasPendientes++;
        if (estaCuotaVencida(c.fechaVencimiento, saldo, ahora)) {
          cuotasVencidas++;
        }
      }
    }

    const estadoCobro = await calcularEstadoCobroVenta(tx, ventaId, saldoPendienteTotal);

    await tx.venta.update({
      where: { id: ventaId },
      data: { estadoCobro, updateAt: new Date() },
    });

    const cuotaHabilitadaSiguiente = obtenerPrimeraCuotaPendiente(
      cuotasActualizadas.map((c) => ({
        numeroCuota: c.numeroCuota,
        fechaVencimiento: c.fechaVencimiento,
        saldoPendiente: toNum(c.saldoPendiente),
      }))
    );
    let cuotaSiguienteNormalizada = null;
    if (cuotaHabilitadaSiguiente) {
      const cuotaSiguiente = cuotasActualizadas.find(
        (c) => c.numeroCuota === cuotaHabilitadaSiguiente.numeroCuota
      );
      if (cuotaSiguiente) {
        cuotaSiguienteNormalizada = {
          ...cuotaSiguiente,
          montoOriginal: toNum(cuotaSiguiente.montoOriginal),
          montoRecargoManual: toNum(cuotaSiguiente.montoRecargoManual),
          montoTotalExigible: toNum(cuotaSiguiente.montoTotalExigible),
          montoPagado: toNum(cuotaSiguiente.montoPagado),
          saldoPendiente: toNum(cuotaSiguiente.saldoPendiente),
        };
      }
    }

    return {
      pago: { ...pagoCreado, monto: toNum(pagoCreado.monto) },
      cuota: {
        ...cuotaActualizada,
        montoOriginal: toNum(cuotaActualizada.montoOriginal),
        montoRecargoManual: toNum(cuotaActualizada.montoRecargoManual),
        montoTotalExigible: toNum(cuotaActualizada.montoTotalExigible),
        montoPagado: toNum(cuotaActualizada.montoPagado),
        saldoPendiente: toNum(cuotaActualizada.saldoPendiente),
      },
      resumen: {
        montoTotalPagado,
        saldoPendienteTotal,
        cuotasPagas,
        cuotasPendientes,
        cuotasVencidas,
        estadoCobro,
      },
      cuotaHabilitadaSiguiente: cuotaSiguienteNormalizada,
    };
  });

  return result;
}

interface AplicarRecargoPayload {
  cuotaId: number;
  montoRecargo: number;
}

export async function aplicarRecargoManualEnVenta(
  ventaId: number,
  payload: AplicarRecargoPayload,
  user?: PagoUserContext
) {
  const venta = await prisma.venta.findUnique({
    where: { id: ventaId },
    select: { id: true, estado: true, estadoOperativo: true },
  });

  if (!venta) {
    const error = new Error('Venta no encontrada') as any;
    error.statusCode = 404;
    throw error;
  }

  assertVentaAdmitePagos(venta);

  const plan = await planVigenteUnico(prisma, ventaId, { include: PLAN_INCLUDE });

  if (!plan) {
    const error = new Error('La venta no tiene un plan de pago vigente') as any;
    error.statusCode = 409;
    throw error;
  }

  const cuota = await prisma.cuotaPlanPago.findUnique({
    where: { id: payload.cuotaId },
  });

  if (!cuota) {
    const error = new Error('Cuota no encontrada') as any;
    error.statusCode = 404;
    throw error;
  }

  if (cuota.planPagoId !== plan.id) {
    const error = new Error('La cuota indicada no pertenece al plan vigente de la venta') as any;
    error.statusCode = 409;
    throw error;
  }

  const saldoAntes = toNum(cuota.saldoPendiente);
  if (saldoAntes <= 0 || cuota.estadoCuota === 'PAGA') {
    const error = new Error('La cuota ya está paga o no tiene saldo pendiente') as any;
    error.statusCode = 409;
    throw error;
  }

  const ahora = new Date();
  if (!estaCuotaVencida(cuota.fechaVencimiento, saldoAntes, ahora)) {
    const error = new Error('Solo se puede aplicar recargo a una cuota vencida con saldo pendiente') as any;
    error.statusCode = 409;
    throw error;
  }

  const recargoAplicadoBy = user?.email ?? null;

  await prisma.$transaction(async (tx) => {
    // Bug QA 22 y #399: el recargo toca la misma fila que los pagos. Venta bloqueada y montos
    // calculados sobre la cuota releída del plan vigente, para no pisar un pago confirmado en el
    // medio ni recargar una cuota de un plan ya reemplazado.
    const { plan: planVigente, cuota: cuotaBloqueada } = await releerCuotaDelPlanVigente(
      tx,
      ventaId,
      cuota.id,
      MENSAJE_PLAN_REEMPLAZADO_RECARGO
    );
    if (!estaCuotaVencida(cuotaBloqueada.fechaVencimiento, toNum(cuotaBloqueada.saldoPendiente), ahora)) {
      const error = new Error('Solo se puede aplicar recargo a una cuota vencida con saldo pendiente') as any;
      error.statusCode = 409;
      throw error;
    }

    const montoOriginal = toNum(cuotaBloqueada.montoOriginal);
    const montoPagado = toNum(cuotaBloqueada.montoPagado);
    const recargoPrevio = toNum(cuotaBloqueada.montoRecargoManual);
    const nuevoMontoRecargoManual = sumarImportes(recargoPrevio, payload.montoRecargo);
    const montoTotalExigible = calcularMontoTotalExigible(montoOriginal, nuevoMontoRecargoManual);
    const nuevoSaldoPendiente = calcularSaldoPendiente(montoTotalExigible, montoPagado);
    const nuevoEstadoCuota = determinarEstadoCuota(montoPagado, nuevoSaldoPendiente);

    await tx.cuotaPlanPago.update({
      where: { id: cuota.id },
      data: {
        montoRecargoManual: nuevoMontoRecargoManual,
        montoTotalExigible,
        saldoPendiente: nuevoSaldoPendiente,
        estadoCuota: nuevoEstadoCuota,
        recargoAplicadoBy,
        fechaAplicacionRecargo: ahora,
        updateAt: ahora,
      },
    });

    const cuotasActualizadas = await tx.cuotaPlanPago.findMany({
      where: { planPagoId: planVigente.id },
      orderBy: { numeroCuota: 'asc' },
    });

    let saldoPendienteTotal = 0;
    const ref = new Date();

    for (const c of cuotasActualizadas) {
      saldoPendienteTotal = sumarImportes(saldoPendienteTotal, toNum(c.saldoPendiente));
    }

    let cuotasPagas = 0;
    let cuotasPendientes = 0;
    let cuotasVencidas = 0;

    for (const c of cuotasActualizadas) {
      const saldo = toNum(c.saldoPendiente);
      if (c.estadoCuota === 'PAGA') {
        cuotasPagas++;
      } else {
        cuotasPendientes++;
        if (estaCuotaVencida(c.fechaVencimiento, saldo, ref)) {
          cuotasVencidas++;
        }
      }
    }

    const estadoCobro = await calcularEstadoCobroVenta(tx, ventaId, saldoPendienteTotal);

    await tx.venta.update({
      where: { id: ventaId },
      data: { estadoCobro, updateAt: ref },
    });
  });
}

export { reemplazarPlanPagoVigente } from './pagoPlanReemplazo.service';
export { corregirMontoVenta } from './pagoCorreccionMonto.service';
