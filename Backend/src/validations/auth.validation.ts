import { z } from 'zod';
import { PASSWORD_MAX, passwordSchema } from './password.validation';

export const loginSchema = z.object({
    // Misma normalización que al crear/actualizar usuarios (trim + minúsculas) antes de validar.
    email: z.string().trim().toLowerCase().email(),
    // No aplica la política de contraseñas nuevas: si cambia, las cuentas que ya existen siguen entrando. El
    // máximo solo acota el trabajo por solicitud.
    password: z.string().min(1, 'La contraseña es obligatoria').max(PASSWORD_MAX, `La contraseña no puede exceder los ${PASSWORD_MAX} caracteres`),
});

// Activar o recuperar la cuenta con un enlace. Un token con otra forma no es un error de contrato: se
// responde como cualquier enlace que no sirve (auth.controller).
export const usarEnlaceSchema = z.object({
    token: z.string(),
    password: passwordSchema,
});
