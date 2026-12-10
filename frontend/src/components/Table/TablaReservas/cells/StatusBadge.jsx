import React from 'react';

// Fallback de estilos inline (igual que en Ventas)
const baseStyle = {
  display: 'inline-block',
  padding: '2px 10px',
  borderRadius: '9999px',
  fontSize: '12px',
  fontWeight: 600,
  lineHeight: 1.2,
  whiteSpace: 'nowrap',
};

// Mismo diseño que Ventas
const variants = {
  success: { backgroundColor: '#E6F6EA', color: '#11633E', border: '1px solid #A7E3B8', paddingTop: '2.5px', paddingBottom: '2.5px' },
  info:    { backgroundColor: '#E6F0FA', color: '#0F3E9E', border: '1px solid #BBD1F6', paddingTop: '2.5px', paddingBottom: '2.5px' },
  warn:    { backgroundColor: '#FFF4E5', color: '#7A4B00', border: '1px solid #FFD8A8', paddingTop: '2.5px', paddingBottom: '2.5px' },
  danger:  { backgroundColor: '#FDECEC', color: '#8A0F0F', border: '1px solid #F5B5B5', paddingTop: '2.5px', paddingBottom: '2.5px' },
  muted:   { backgroundColor: '#F1F3F5', color: '#495057', border: '1px solid #DEE2E6', paddingTop: '2.5px', paddingBottom: '2.5px' },
};

// Formatea el texto ("ACTIVA" -> "Activa")
const humanize = (s) =>
  !s ? '—' : String(s).toLowerCase().replace(/_/g, ' ').replace(/^\w/, c => c.toUpperCase());

// Mapeo exacto de EstadoReserva
function pickVariant(estado) {
  switch (estado?.toUpperCase()) {
    case 'ACTIVA':
      return 'success';
    case 'ACEPTADA':
      return 'info';
    case 'RECHAZADA':
    case 'CANCELADA':
      return 'danger';
    case 'CONTRAOFERTA':
      return 'warn';
    case 'EXPIRADA':
    case 'VENCIDA':
      return 'muted';
    default:
      return 'muted';
  }
}

// R-02: una reserva consumida por una venta conserva su estado (p. ej. Aceptada); el sufijo la
// distingue de una reserva vigente con el mismo estado. No es un estado nuevo.
export const SUFIJO_CONSUMIDA = 'con venta';
const TITULO_CONSUMIDA = 'Reserva consumida por una venta: se conserva como historial y no ocupa el lote';

export default function StatusBadge({ value, consumida = false }) {
  const estadoRaw = value || '';
  const label = humanize(estadoRaw);
  const variant = consumida ? 'muted' : pickVariant(estadoRaw);
  const texto = consumida ? `${label} · ${SUFIJO_CONSUMIDA}` : label;

  return (
    <span
      className={`tl-badge tl-badge--${variant}`}
      style={{ ...baseStyle, ...variants[variant] }}
      title={consumida ? TITULO_CONSUMIDA : label}
    >
      {texto}
    </span>
  );
}
