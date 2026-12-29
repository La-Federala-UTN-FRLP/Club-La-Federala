// Constantes y utilidades compartidas del submódulo Pagos (evita inflar pago.service.ts)
import { Decimal } from '../generated/prisma/runtime/library';
import type { EstadoCobro, Moneda, Prisma } from '../generated/prisma';
import { determinarEstadoCobro, montoEsperadoCuotas } from '../domain/pagoState/pagoState.rules';

export const VENTA_INCLUDE_PAGOS = {
  lote: { select: { id: true, numero: true, fraccion: { select: { numero: true } } } },
  comprador: { select: { id: true, nombre: true, apellido: true, razonSocial: true } },
  compradores: { select: { id: true, nombre: true, apellido: true, razonSocial: true } },
  inmobiliaria: { select: { id: true, nombre: true } },
  reservaConsumo: { select: { id: true, sena: true, monedaSena: true, fechaReserva: true } },
} as const;

export const PLAN_INCLUDE = {
  cuotas: { orderBy: { numeroCuota: 'asc' as const } },
} as const;

export function toNum(val: Decimal | number): number {
  return typeof val === 'number' ? val : val.toNumber();
}

export function roundMoney2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * Importe admisible para la versión que crea una corrección de monto con la seña en otra moneda (AI-080,
 * opción C): positivo y sin superar el monto nuevo de la venta, en la misma moneda. Lo usan la corrección
 * y la coherencia de la cadena, para que decidan igual.
 */
export function capitalCorreccionAdmisible(capital: Decimal.Value, montoNuevo: Decimal.Value): boolean {
  const c = new Decimal(capital);
  return c.gt(0) && c.lte(montoNuevo);
}

/**
 * Seña que se descuenta del monto de la venta para un plan en `monedaPlan` (AI-080, #447). Es la única
 * decisión sobre monedas del circuito de la seña: la usan el alta del plan, el contexto de pagos, la
 * coherencia de la financiación y, a través de ella, la corrección de monto.
 *
 * La seña cuenta solo si su moneda, la de la venta y la del plan son la misma. Devuelve:
 * - el importe a restar, o 0 si la venta no tiene seña: el plan se controla contra monto − seña;
 * - null si no aplica: el plan (#430) o la seña están en otra moneda que la venta. No hay tipo de cambio,
 *   así que la seña no se resta y el plan no se controla contra el monto.
 * Sin `monedaPlan`, responde para un plan en la moneda de la venta.
 */
export function senaImputable(
  venta: { moneda: Moneda },
  reserva: { sena: Decimal.Value | null; monedaSena: Moneda } | null | undefined,
  monedaPlan: Moneda = venta.moneda
): Decimal | null {
  if (monedaPlan !== venta.moneda) return null;
  const sena = new Decimal(reserva?.sena ?? 0);
  if (!reserva || sena.lte(0)) return new Decimal(0);
  return reserva.monedaSena === venta.moneda ? sena : null;
}

export type PagoUserContext = {
  email?: string;
  role?: string;
};

/**
 * Estado de cobro que calculan el pago, el recargo y el reemplazo (RN-008, AI-063). El saldo es el
 * del plan vigente; el importe pagado es Σ de todos los pagos registrados de la venta, también los
 * imputados a planes reemplazados. Antes, pago y recargo contaban solo los pagos del plan vigente:
 * un recargo sobre un plan nuevo sin pagos dejaba en PENDIENTE una venta con pagos anteriores. Los
 * pagos solo se suman para saber si hubo alguno; el saldo no los resta otra vez. La seña de la reserva
 * no es un pago registrado y no interviene, como antes.
 */
export async function calcularEstadoCobroVenta(
  tx: Prisma.TransactionClient,
  ventaId: number,
  saldoPendientePlanVigente: number
): Promise<EstadoCobro> {
  const agg = await tx.pagoRegistrado.aggregate({ where: { ventaId }, _sum: { monto: true } });
  return determinarEstadoCobro(toNum(agg._sum.monto ?? 0), saldoPendientePlanVigente);
}

export const MENSAJE_FINANCIACION_REQUIERE_REVISION =
  'La financiación de esta venta requiere revisión: su historial de planes de pago no permite determinar con seguridad la deuda (los planes no coinciden con el monto de la venta menos la seña, con las correcciones de monto registradas o con el saldo refinanciado de la versión anterior, las cuotas de un plan no suman su importe, falta una versión, hay más de un plan vigente o las versiones del plan no están todas en la misma moneda). No se hicieron cambios.';

/** Por qué una financiación requiere revisión (#315, AI-063). */
export type CausaRevisionFinanciacion =
  | 'MULTIPLES_PLANES_VIGENTES'
  | 'CADENA_FINANCIACION_INCOMPLETA'
  | 'PLAN_INICIAL_NO_COINCIDE'
  | 'CORRECCION_MONTO_INCONSISTENTE'
  | 'REEMPLAZO_NO_CONSERVA_SALDO'
  | 'CUOTAS_NO_COINCIDEN_CON_PLAN'
  | 'MONEDA_PLANES_DISTINTAS';

/** Rechazo de M3 (409, sin escrituras). `causa` queda en el error para los tests y los logs. */
export function errorFinanciacionEnRevision(causa: CausaRevisionFinanciacion | null): Error & { statusCode: number; causa: CausaRevisionFinanciacion | null } {
  const error = new Error(MENSAJE_FINANCIACION_REQUIERE_REVISION) as Error & { statusCode: number; causa: CausaRevisionFinanciacion | null };
  error.statusCode = 409;
  error.causa = causa;
  return error;
}

export type BaseFinanciacion = {
  /** El plan inicial cierra con monto − seña y cada corrección de monto registrada encadena con él. */
  coherente: boolean;
  causa: CausaRevisionFinanciacion | null;
  /** Total del plan inicial; null si la venta no tiene planes. */
  montoPlanInicial: number | null;
  /** Seña que se descuenta del monto (`senaImputable`); 0 si no hay o si está en otra moneda (AI-080). */
  senaConsiderada: number;
  /**
   * La venta tiene seña y está en otra moneda que la venta (AI-080): no se descuenta y, en una corrección
   * de monto, el importe del plan nuevo lo determina el operador (revisión del PR #459, opción C).
   */
  senaEnOtraMoneda: boolean;
};

const SELECT_PLAN_BASE = {
  id: true, version: true, montoTotalPlanificado: true, montoAnticipo: true, tipoFinanciacion: true,
  moneda: true, origen: true, esVigente: true,
} as const satisfies Prisma.PlanPagoSelect;

const SELECT_CORRECCION_BASE = {
  montoAnterior: true, montoNuevo: true, senaConsiderada: true, moneda: true,
  versionAnterior: true, versionNueva: true,
} as const satisfies Prisma.CorreccionMontoVentaSelect;

const SELECT_RESERVA_BASE = { sena: true, monedaSena: true } as const satisfies Prisma.ReservaSelect;

/** Todo lo que necesita la regla de M3 sobre una venta, ya leído (`decidirBaseFinanciacion`). */
export type DatosBaseFinanciacion = {
  montoVenta: Decimal.Value;
  monedaVenta: Moneda;
  /** Todas las versiones de la venta, vigentes o no y en cualquier moneda. */
  planes: Prisma.PlanPagoGetPayload<{ select: typeof SELECT_PLAN_BASE }>[];
  /** Ordenadas por `versionNueva` ascendente. */
  correcciones: Prisma.CorreccionMontoVentaGetPayload<{ select: typeof SELECT_CORRECCION_BASE }>[];
  reserva: Prisma.ReservaGetPayload<{ select: typeof SELECT_RESERVA_BASE }> | null;
  /** Σ exigible y Σ capital de las cuotas de cada plan. */
  exigiblePorPlan: { planPagoId: number; _sum: { montoTotalExigible: Decimal | null; montoOriginal: Decimal | null } }[];
  /** Σ pagos registrados de la venta imputados a cada plan. */
  pagosPorPlan: { planPagoId: number; _sum: { monto: Decimal | null } }[];
};

// #401 (AI-064): igualdad exacta. La tolerancia anterior de 0,01 no era una regla aprobada y ocultaba
// diferencias económicas reales de un centavo; no hay datos financieros reales que requieran conservarla.
const igualMonto = (a: Decimal.Value, b: Decimal.Value) => new Decimal(a).equals(new Decimal(b));

/**
 * Coherencia de la base de la financiación (AI-063, #315). Regla única y pura: recibe los datos ya leídos
 * y no consulta la base. La usan, a través de `evaluarBaseFinanciacion` (una venta), el contexto de pagos,
 * el pago, el recargo, el reemplazo y la corrección de monto, siempre con el monto leído con la venta
 * bloqueada cuando decide una escritura; y, a través de `evaluarBasesFinanciacion` (varias ventas), el
 * reporte de cuotas vencidas (#436).
 *
 * Toda la cadena de versiones parte del plan inicial, que se crea sobre venta − seña
 * (`createPlanPagoInicial`, al centavo). Sin correcciones de monto, el plan inicial debe
 * cerrar con el monto actual. Con correcciones (`CorreccionMontoVenta`), el plan inicial cierra con el
 * monto anterior a la primera, cada corrección parte del monto en que terminó la anterior, usa la seña
 * actual y la moneda de sus planes, el plan que cerró y el que creó financian exactamente
 * monto − seña antes y después (la corrección exige que no haya pagos ni recargos), el plan nuevo es
 * CORRECCION_MONTO, y la última termina en el monto actual. Un plan CORRECCION_MONTO sin su registro
 * o un registro que no encaja con sus planes no oculta la diferencia: la venta requiere revisión.
 * Los reemplazos posteriores no se comparan con el monto: difieren legítimamente por pagos y recargos.
 *
 * Conservación entre versiones (cierre de D3.2A, punto 4): toda versión que no sea una corrección de
 * monto registrada (corrección de cuotas, refinanciación o versión histórica sin origen) refinancia el
 * saldo real de la anterior, y desde el primer reemplazo (I6) se guardó con ese importe:
 * importe(k+1) = Σ exigible de las cuotas de k (original + recargo) − Σ pagos imputados a k. Un plan
 * reemplazado ya no recibe pagos ni recargos y nada borra planes, cuotas ni pagos, así que esa
 * evidencia queda fija. Si no coincide (al centavo), la deuda vigente no surge del historial:
 * por ejemplo, una refinanciación por más que el saldo sin recargos que lo expliquen, o un pago
 * imputado al plan anterior después de reemplazarlo. Los recargos del plan anterior se cuentan una sola
 * vez (en su exigible); los del plan nuevo no intervienen.
 *
 * Importe nominal y cuotas (#401, AI-064): el capital de las cuotas de cada versión (Σ montoOriginal, sin
 * recargos, que son un concepto adicional) suma lo que exige su tipo de financiación
 * (`montoEsperadoCuotas`, la misma regla del alta). Si no, CUOTAS_NO_COINCIDEN_CON_PLAN: la deuda real
 * (las cuotas) difiere del importe que se validó (el total del plan).
 *
 * Antes que todo eso (revisión de #434), la cadena tiene que ser reconstruible:
 * - más de un plan vigente → MULTIPLES_PLANES_VIGENTES: no hay un plan sobre el cual operar ni una
 *   deuda determinable (no se elige uno ni se suman);
 * - versiones que no son exactamente 1..n (falta la versión 1 o hay un salto) →
 *   CADENA_FINANCIACION_INCOMPLETA: falta evidencia para comparar el plan inicial o la conservación.
 * Una venta sin planes no requiere revisión (todavía no hay financiación). Que una versión histórica no
 * tenga origen ni motivo no la vuelve inconsistente: es anterior a la trazabilidad. No se infieren ni se
 * crean versiones faltantes.
 *
 * Moneda (AI-071, reemplaza la herencia obligatoria de AI-067): el plan tiene moneda propia, que puede
 * diferir de `Venta.moneda`. Todas las versiones de una venta (vigente e históricas) están en la misma
 * moneda entre sí, porque el reemplazo y la corrección no la cambian; si no → MONEDA_PLANES_DISTINTAS,
 * evaluado antes que los importes (el saldo refinanciado no es comparable entre monedas).
 * - Planes en la moneda de la venta: se aplican todas las comparaciones contra monto y seña.
 * - Planes en otra moneda: no hay tipo de cambio, así que no se compara el plan inicial ni la cadena de
 *   correcciones contra el monto o la seña. Una corrección de monto registrada (o una versión
 *   CORRECCION_MONTO) en ese caso no encaja: la corrección solo existe con monedas iguales →
 *   CORRECCION_MONTO_INCONSISTENTE. La conservación del saldo entre versiones y las cuotas frente al
 *   importe de su versión se comprueban siempre: son importes en la moneda del plan.
 * - Planes en la moneda de la venta con la seña en otra (AI-080): el plan inicial tampoco se compara con
 *   el monto. La corrección de monto sí existe, sin restar la seña (senaConsiderada = 0), y el importe de
 *   la versión nueva lo determina el operador (opción C, revisión del PR #459): no hay tipo de cambio para
 *   saber cuánto de la seña cubre la venta. De esa cadena se comprueba que los montos encadenen, que
 *   termine en el monto actual y que cada versión creada por una corrección financie un importe positivo
 *   que no supere el monto nuevo que esa corrección registró (es la misma moneda: la venta). El importe
 *   elegido queda en la versión del plan, que no se edita.
 */
export function decidirBaseFinanciacion({
  montoVenta, monedaVenta, planes, correcciones, reserva, exigiblePorPlan, pagosPorPlan,
}: DatosBaseFinanciacion): BaseFinanciacion {
  const porVersion = new Map(planes.map((p) => [p.version, p]));
  const planInicial = porVersion.get(1);
  // null: el plan o la seña están en otra moneda y no hay monto − seña contra el cual controlar.
  const senaDelPlan = senaImputable({ moneda: monedaVenta }, reserva, planInicial?.moneda);
  const sena = senaDelPlan ?? new Decimal(0);
  const senaEnOtraMoneda = reserva != null && new Decimal(reserva.sena ?? 0).gt(0) && reserva.monedaSena !== monedaVenta;
  const base = {
    montoPlanInicial: planInicial ? toNum(planInicial.montoTotalPlanificado) : null,
    senaConsiderada: sena.toNumber(),
    senaEnOtraMoneda,
  };
  if (planes.length === 0) return { coherente: true, causa: null, ...base };
  if (planes.filter((p) => p.esVigente).length > 1) {
    return { coherente: false, causa: 'MULTIPLES_PLANES_VIGENTES', ...base };
  }
  // @@unique([ventaId, version]): sin repetidas, la cadena es 1..n si cada posición tiene su versión.
  const versiones = planes.map((p) => p.version).sort((a, b) => a - b);
  if (!planInicial || versiones.some((v, i) => v !== i + 1)) {
    return { coherente: false, causa: 'CADENA_FINANCIACION_INCOMPLETA', ...base };
  }
  // AI-071: el reemplazo y la corrección conservan la moneda; versiones en monedas distintas no forman
  // una cadena comparable.
  const monedaPlanes = planInicial.moneda;
  if (planes.some((p) => p.moneda !== monedaPlanes)) {
    return { coherente: false, causa: 'MONEDA_PLANES_DISTINTAS', ...base };
  }
  const mismaMonedaQueVenta = monedaPlanes === monedaVenta;

  const registradas = new Set(correcciones.map((c) => c.versionNueva));
  if (mismaMonedaQueVenta) {
    const montoInicial = correcciones.length > 0 ? correcciones[0].montoAnterior : montoVenta;
    if (senaDelPlan != null && !igualMonto(new Decimal(planInicial.montoTotalPlanificado).plus(sena), montoInicial)) {
      return { coherente: false, causa: 'PLAN_INICIAL_NO_COINCIDE', ...base };
    }

    let montoEsperado: Decimal.Value = montoInicial;
    for (const c of correcciones) {
      const anterior = porVersion.get(c.versionAnterior);
      const nuevo = porVersion.get(c.versionNueva);
      const encaja =
        anterior != null && nuevo != null && nuevo.origen === 'CORRECCION_MONTO' &&
        igualMonto(c.montoAnterior, montoEsperado) &&
        igualMonto(c.senaConsiderada, sena) &&
        c.moneda === anterior.moneda && c.moneda === nuevo.moneda &&
        (senaDelPlan == null || igualMonto(anterior.montoTotalPlanificado, new Decimal(c.montoAnterior).minus(sena))) &&
        (senaDelPlan == null
          ? capitalCorreccionAdmisible(nuevo.montoTotalPlanificado, c.montoNuevo)
          : igualMonto(nuevo.montoTotalPlanificado, new Decimal(c.montoNuevo).minus(sena)));
      if (!encaja) return { coherente: false, causa: 'CORRECCION_MONTO_INCONSISTENTE', ...base };
      montoEsperado = c.montoNuevo;
    }
    const sinRegistro = planes.some((p) => p.origen === 'CORRECCION_MONTO' && !registradas.has(p.version));
    if (sinRegistro || !igualMonto(montoEsperado, montoVenta)) {
      return { coherente: false, causa: 'CORRECCION_MONTO_INCONSISTENTE', ...base };
    }
  } else if (correcciones.length > 0 || planes.some((p) => p.origen === 'CORRECCION_MONTO')) {
    // Con el plan en otra moneda la corrección de monto se rechaza (no hay tipo de cambio para
    // recalcular monto − seña): un registro así no surge de las operaciones vigentes.
    return { coherente: false, causa: 'CORRECCION_MONTO_INCONSISTENTE', ...base };
  }

  const exigible = new Map(exigiblePorPlan.map((g) => [g.planPagoId, new Decimal(g._sum.montoTotalExigible ?? 0)]));
  const pagado = new Map(pagosPorPlan.map((g) => [g.planPagoId, new Decimal(g._sum.monto ?? 0)]));
  for (const p of planes) {
    if (p.version <= 1 || registradas.has(p.version)) continue;
    const anterior = porVersion.get(p.version - 1)!; // la cadena ya se verificó completa
    const saldoAnterior = (exigible.get(anterior.id) ?? new Decimal(0)).minus(pagado.get(anterior.id) ?? new Decimal(0));
    if (!igualMonto(p.montoTotalPlanificado, saldoAnterior)) {
      return { coherente: false, causa: 'REEMPLAZO_NO_CONSERVA_SALDO', ...base };
    }
  }

  const capitalCuotas = new Map(exigiblePorPlan.map((g) => [g.planPagoId, new Decimal(g._sum.montoOriginal ?? 0)]));
  for (const p of planes) {
    const esperado = montoEsperadoCuotas(p.tipoFinanciacion, toNum(p.montoTotalPlanificado), toNum(p.montoAnticipo));
    if (!igualMonto(capitalCuotas.get(p.id) ?? 0, esperado)) {
      return { coherente: false, causa: 'CUOTAS_NO_COINCIDEN_CON_PLAN', ...base };
    }
  }
  return { coherente: true, causa: null, ...base };
}

/** Lee la financiación de una venta y decide con la regla única (`decidirBaseFinanciacion`). */
export async function evaluarBaseFinanciacion(
  db: Prisma.TransactionClient,
  ventaId: number,
  montoVenta: Decimal.Value,
  monedaVenta: Moneda
): Promise<BaseFinanciacion> {
  const [planes, correcciones, reserva, exigiblePorPlan, pagosPorPlan] = await Promise.all([
    db.planPago.findMany({ where: { ventaId }, select: SELECT_PLAN_BASE }),
    db.correccionMontoVenta.findMany({
      where: { ventaId }, orderBy: { versionNueva: 'asc' }, select: SELECT_CORRECCION_BASE,
    }),
    db.reserva.findUnique({ where: { ventaId }, select: SELECT_RESERVA_BASE }),
    db.cuotaPlanPago.groupBy({
      by: ['planPagoId'], where: { planPago: { ventaId } }, _sum: { montoTotalExigible: true, montoOriginal: true },
    }),
    db.pagoRegistrado.groupBy({ by: ['planPagoId'], where: { ventaId }, _sum: { monto: true } }),
  ]);
  return decidirBaseFinanciacion({ montoVenta, monedaVenta, planes, correcciones, reserva, exigiblePorPlan, pagosPorPlan });
}

/** Agrupa filas por la clave que devuelve `clave`, conservando el orden de lectura. */
function agruparPor<T>(filas: T[], clave: (fila: T) => number | undefined): Map<number, T[]> {
  const grupos = new Map<number, T[]>();
  for (const fila of filas) {
    const k = clave(fila);
    if (k === undefined) continue;
    const grupo = grupos.get(k);
    if (grupo) grupo.push(fila);
    else grupos.set(k, [fila]);
  }
  return grupos;
}

/**
 * La misma evaluación para varias ventas (#436), con cinco consultas en total sea cual sea la cantidad y
 * ninguna si la lista está vacía. Para cada venta da lo mismo que `evaluarBaseFinanciacion`: lee todos sus
 * planes, en cualquier moneda, y decide con `decidirBaseFinanciacion`. Como son varias lecturas, quien
 * llama debe pasar una transacción con un único snapshot (REPEATABLE READ).
 */
export async function evaluarBasesFinanciacion(
  db: Prisma.TransactionClient,
  ventas: { id: number; monto: Decimal.Value; moneda: Moneda }[]
): Promise<Map<number, BaseFinanciacion>> {
  if (ventas.length === 0) return new Map();
  const ventaId = { in: [...new Set(ventas.map((v) => v.id))] };
  const [planes, correcciones, reservas, exigibles, pagos] = await Promise.all([
    db.planPago.findMany({ where: { ventaId }, select: { ...SELECT_PLAN_BASE, ventaId: true } }),
    db.correccionMontoVenta.findMany({
      where: { ventaId }, orderBy: { versionNueva: 'asc' }, select: { ...SELECT_CORRECCION_BASE, ventaId: true },
    }),
    db.reserva.findMany({ where: { ventaId }, select: { ...SELECT_RESERVA_BASE, ventaId: true } }),
    db.cuotaPlanPago.groupBy({
      by: ['planPagoId'], where: { planPago: { ventaId } }, _sum: { montoTotalExigible: true, montoOriginal: true },
    }),
    // También por venta: como en la evaluación individual, solo cuentan los pagos registrados en ella.
    db.pagoRegistrado.groupBy({ by: ['ventaId', 'planPagoId'], where: { ventaId }, _sum: { monto: true } }),
  ]);

  const ventaDelPlan = new Map(planes.map((p) => [p.id, p.ventaId]));
  const planesPorVenta = agruparPor(planes, (p) => p.ventaId);
  const correccionesPorVenta = agruparPor(correcciones, (c) => c.ventaId);
  const reservaPorVenta = new Map(reservas.map((r) => [r.ventaId, r]));
  const exigiblePorVenta = agruparPor(exigibles, (e) => ventaDelPlan.get(e.planPagoId));
  const pagosPorVenta = agruparPor(pagos, (p) => p.ventaId);

  return new Map(ventas.map((v) => [v.id, decidirBaseFinanciacion({
    montoVenta: v.monto,
    monedaVenta: v.moneda,
    planes: planesPorVenta.get(v.id) ?? [],
    correcciones: correccionesPorVenta.get(v.id) ?? [],
    reserva: reservaPorVenta.get(v.id) ?? null,
    exigiblePorPlan: exigiblePorVenta.get(v.id) ?? [],
    pagosPorPlan: pagosPorVenta.get(v.id) ?? [],
  })]));
}

/**
 * M3 (AI-063): con la financiación en revisión no se registran pagos ni recargos, no se reemplaza el
 * plan y no se corrige el monto. 409 sin escrituras; la consulta sigue disponible. No cancela la venta
 * ni cambia su estado de cobro. Se llama con la venta bloqueada y el monto leído bajo ese lock.
 */
export async function assertFinanciacionSinRevision(
  db: Prisma.TransactionClient,
  ventaId: number,
  montoVenta: Decimal.Value,
  monedaVenta: Moneda
): Promise<BaseFinanciacion> {
  const base = await evaluarBaseFinanciacion(db, ventaId, montoVenta, monedaVenta);
  if (!base.coherente) throw errorFinanciacionEnRevision(base.causa);
  return base;
}

/**
 * Plan vigente de la venta para una escritura financiera (revisión de #434). Con más de un plan vigente
 * no se elige ninguno (ni el de mayor versión): 409 de M3 con MULTIPLES_PLANES_VIGENTES, sin escrituras.
 * Lo usan las validaciones previas y las relecturas con la venta bloqueada; el índice único parcial
 * `PlanPago_ventaId_vigente_key` sigue pendiente de activación (T-10) y no se presupone.
 */
export async function planVigenteUnico<A extends { select?: Prisma.PlanPagoSelect; include?: Prisma.PlanPagoInclude }>(
  db: Prisma.TransactionClient,
  ventaId: number,
  args: A
): Promise<Prisma.PlanPagoGetPayload<A> | null> {
  const vigentes = await db.planPago.findMany({ ...(args as object), where: { ventaId, esVigente: true }, take: 2 });
  if (vigentes.length > 1) throw errorFinanciacionEnRevision('MULTIPLES_PLANES_VIGENTES');
  return (vigentes[0] ?? null) as Prisma.PlanPagoGetPayload<A> | null;
}

export const MENSAJE_VENTA_CANCELADA_SIN_PLANES ='No se pueden crear ni reemplazar planes de pago sobre una venta cancelada';

/**
 * #399 (decisión aprobada, extensión de PAG-28): una venta cancelada no admite crear ni reemplazar
 * planes. Conserva sus planes, cuotas y pagos como historial: no se cierran ni se modifican.
 */
export function assertVentaAdmitePlanes(venta: { estado: string }): void {
  if (venta.estado === 'CANCELADA') {
    const error = new Error(MENSAJE_VENTA_CANCELADA_SIN_PLANES) as any;
    error.statusCode = 409;
    throw error;
  }
}

/**
 * Barrera de la base (#399): con los services serializados en la venta no debería ocurrir, pero una
 * escritura que no pasa por ellos puede chocar con @@unique([ventaId, version]) o con el índice
 * candidato de un plan vigente por venta. La transacción ya se revirtió: se responde 409 con un
 * mensaje claro en lugar del genérico de unicidad.
 */
export async function conConflictoDeUnicidad<T>(mensaje: string, operacion: () => Promise<T>): Promise<T> {
  try {
    return await operacion();
  } catch (e: any) {
    if (e?.code === 'P2002') {
      const error = new Error(mensaje) as any;
      error.statusCode = 409;
      throw error;
    }
    throw e;
  }
}
