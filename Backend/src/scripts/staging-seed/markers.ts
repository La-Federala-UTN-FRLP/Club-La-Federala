// Marcadores del dataset de demostración. Toda fila creada por el seed se reconoce por uno de ellos;
// la limpieza selectiva y la preservación de datos existentes dependen de que sean inequívocos.

export const DEMO_EMAIL_DOMAIN = 'example.com'; // dominio reservado (RFC 2606)
export const DEMO_EMAIL_PREFIX = 'demo.';
export const DEMO_INMO_SUFFIX = ' (DEMO)';           // Inmobiliaria.razonSocial
export const DEMO_PERSONA_PREFIX = 'DEMO-';          // Persona.identificadorValor con identificadorTipo OTRO
export const DEMO_LOTE_PREFIX = '[DEMO]';            // Lote.descripcion
export const DEMO_NUMERO_PREFIX = 'DEMO-';           // Reserva/Venta/Prioridad.numero
export const DEMO_PROMO_PREFIX = '[DEMO]';           // Promocion.explicacion
export const DEMO_PAGO_PREFIX = 'DEMO-PAG-';         // PagoRegistrado.referencia
export const DEMO_ARCHIVO_PREFIX = 'DEMO_';          // Archivos.nombreArchivo

export const isDemoEmail = (email: string) =>
    email.startsWith(DEMO_EMAIL_PREFIX) && email.endsWith(`@${DEMO_EMAIL_DOMAIN}`);
export const isDemoInmobiliaria = (razonSocial: string) => razonSocial.endsWith(DEMO_INMO_SUFFIX);
export const isDemoPersona = (tipo: string, valor: string) => tipo === 'OTRO' && valor.startsWith(DEMO_PERSONA_PREFIX);
export const isDemoLote = (descripcion: string | null) => (descripcion ?? '').startsWith(DEMO_LOTE_PREFIX);
export const isDemoNumero = (numero: string) => numero.startsWith(DEMO_NUMERO_PREFIX);
