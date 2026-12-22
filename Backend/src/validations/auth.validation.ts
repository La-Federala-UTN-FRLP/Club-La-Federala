import { z } from 'zod';
import { passwordIngresadaSchema, passwordSchema } from './password.validation';

export const loginSchema = z.object({
    // Misma normalización que al crear/actualizar usuarios (trim + minúsculas) antes de validar.
    email: z.string().trim().toLowerCase().email(),
    // No aplica la política de contraseñas nuevas: si cambia, las cuentas que ya existen siguen entrando. El
    // máximo solo acota el trabajo por solicitud.
    password: passwordIngresadaSchema,
});

// Activar o recuperar la cuenta con un enlace. Un token con otra forma no es un error de contrato: se
// responde como cualquier enlace que no sirve (auth.controller).
export const usarEnlaceSchema = z.object({
    token: z.string(),
    password: passwordSchema,
});
