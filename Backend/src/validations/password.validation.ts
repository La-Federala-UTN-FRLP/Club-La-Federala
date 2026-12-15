import { z } from 'zod';

// Política TRANSITORIA, a resolver con el Club antes del go-live (docs/architecture/identidad-y-acceso.md).
// El máximo acota el trabajo por solicitud; una contraseña más larga se rechaza, nunca se trunca.
export const PASSWORD_MIN = 6;
export const PASSWORD_MAX = 128;

// Para fijar una contraseña nueva; el login no la usa, porque solo compara con la guardada.
// Secuencia exacta: sin trim, cambio de mayúsculas ni normalización Unicode.
export const passwordSchema = z.string()
    .min(PASSWORD_MIN, `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres`)
    .max(PASSWORD_MAX, `La contraseña no puede exceder los ${PASSWORD_MAX} caracteres`);
