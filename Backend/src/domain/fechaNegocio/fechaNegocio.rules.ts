// domain/fechaNegocio/fechaNegocio.rules.ts
// Días calendario del negocio (#348, AI-067). Reglas puras: sin Prisma ni dependencias de la zona del proceso.
//
// Dos clases de fecha, que no se mezclan:
// - Instantes reales (createdAt, fechaPago, "ahora"): su día de negocio es el de Buenos Aires.
// - Fechas calendario guardadas como instante (CuotaPlanPago.fechaVencimiento): el frontend las manda a
//   las 12:00Z y la API con "YYYY-MM-DD" las guarda a las 00:00Z. Su día es la parte de fecha en UTC;
//   pasarlas a Buenos Aires correría al día anterior las de 00:00Z (AI-025).

/** Zona de negocio del club: el "hoy" de reportes, pagos y recargos. */
export const ZONA_NEGOCIO = 'America/Argentina/Buenos_Aires';

// en-CA formatea como YYYY-MM-DD. La zona va explícita: no depende de TZ del proceso (Cloud Run usa UTC).
const FORMATO_DIA_NEGOCIO = new Intl.DateTimeFormat('en-CA', {
  timeZone: ZONA_NEGOCIO,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** Día de Buenos Aires (YYYY-MM-DD) en el que cae un instante real. */
export function diaNegocio(instante: Date = new Date()): string {
  return FORMATO_DIA_NEGOCIO.format(instante);
}

/** Día (YYYY-MM-DD) de una fecha calendario guardada como instante (por ejemplo, un vencimiento). */
export function diaCalendario(fecha: Date): string {
  return fecha.toISOString().slice(0, 10);
}
