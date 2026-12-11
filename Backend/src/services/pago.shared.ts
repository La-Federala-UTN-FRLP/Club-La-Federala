// Constantes y utilidades compartidas del submódulo Pagos (evita inflar pago.service.ts)
import { Decimal } from '../generated/prisma/runtime/library';

export const VENTA_INCLUDE_PAGOS = {
  lote: { select: { id: true, numero: true, fraccion: { select: { numero: true } } } },
  comprador: { select: { id: true, nombre: true, apellido: true, razonSocial: true } },
  compradores: { select: { id: true, nombre: true, apellido: true, razonSocial: true } },
  inmobiliaria: { select: { id: true, nombre: true } },
  reservaConsumo: { select: { id: true, sena: true, fechaReserva: true } },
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

export type PagoUserContext = {
  email?: string;
  role?: string;
};

export const MENSAJE_VENTA_CANCELADA_SIN_PLANES = 'No se pueden crear ni reemplazar planes de pago sobre una venta cancelada';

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
