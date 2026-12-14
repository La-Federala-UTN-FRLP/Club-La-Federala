// src/components/TablaVentas/utils/formatters.jsx
import React from 'react';
import StatusBadge from '../cells/StatusBadge';
import { fmtMonto, fmtMontoSinMoneda } from '../../../../utils/pagoUtils';
import { monedaDeVenta } from '../../../../utils/ventaState';

// Formateadores específicos para la tabla de ventas

export const fmtMoney = (v) => {
  if (v == null || v === '') return '—';
  const n = Number(v);
  if (Number.isNaN(n)) return '—';
  return n.toLocaleString('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 });
};

/**
 * Monto de una venta en la moneda de su plan vigente (#355, AI-067), con el formato de Pagos.
 * Sin moneda determinada (sin plan, o planes vigentes de monedas distintas) se muestra el importe
 * sin símbolo: no se asume ARS ni USD y no se convierte.
 */
export const fmtMontoVenta = (venta) => {
  const monto = venta?.monto ?? venta?.amount;
  const moneda = monedaDeVenta(venta);
  return moneda ? fmtMonto(monto, moneda) : fmtMontoSinMoneda(monto);
};

export const fmtEstado = (s) => {
  if (!s) return '—';
  return String(s).toLowerCase().replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase());
};

export const fmtFecha = (fecha) => {
  if (!fecha) return '—';
  try {
    const date = new Date(fecha);
    if (isNaN(date.getTime())) return '—';
    return date.toLocaleDateString('es-AR');
  } catch {
    return '—';
  }
};

export const fmtPlazoEscritura = (dias) => {
  if (dias == null || dias === '') return '—';
  const n = Number(dias);
  if (Number.isNaN(n)) return '—';
  return `${n} días`;
};

export function formatEstadoVenta(estado) {
  return <StatusBadge status={estado} />;
}

// Helper para formatear tipo de pago (reutilizable en Ver Venta y Dashboard)
export const fmtTipoPago = (tipoPago) => {
  if (!tipoPago || (typeof tipoPago === 'string' && tipoPago.trim().length === 0)) {
    return '—';
  }
  const str = String(tipoPago).trim();
  return str.charAt(0).toUpperCase() + str.slice(1).toLowerCase();
};