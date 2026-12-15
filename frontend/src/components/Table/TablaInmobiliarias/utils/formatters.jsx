// src/components/TablaInmobiliarias/utils/formatters.jsx

// Formateadores específicos para la tabla de inmobiliarias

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
