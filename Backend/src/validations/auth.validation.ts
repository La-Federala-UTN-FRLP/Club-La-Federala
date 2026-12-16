import { z } from 'zod';
import { passwordSchema } from './password.validation';

export const loginSchema = z.object({
    // Misma normalización que al crear/actualizar usuarios (trim + minúsculas) antes de validar.
    email: z.string().trim().toLowerCase().email(),
    password: passwordSchema,
});
