import { z } from 'zod';
import { idParamsSchema } from './params.validation';
import { idDelBody, tieneAlgunCampo, ACTUALIZAR_SIN_CAMPOS } from './body.validation';
import { passwordSchema } from './password.validation';

// Normalización antes de validar: username y email se recortan (email además en minúsculas,
// igual que se busca en el login). La password es una secuencia exacta: no se recorta.
// La coherencia entre rol e inmobiliariaId la decide usuario.service: en una edición depende de los
// valores vigentes de la cuenta.
export const createUsuarioSchema = z.object({
    username: z.string().trim().min(1, 'El nombre de usuario es obligatorio').max(30, 'El nombre de usuario no puede exceder los 30 caracteres'),
    // Sin contraseña la cuenta nace pendiente de activación.
    password: passwordSchema.optional(),
    rol: z.enum(['ADMINISTRADOR', 'INMOBILIARIA', 'GESTOR', 'TECNICO']),
    email: z.string().trim().toLowerCase().email('El correo electrónico no es válido').max(100, 'El correo electrónico no puede exceder los 100 caracteres'),
    inmobiliariaId: idDelBody('de la inmobiliaria').nullable().optional(),
});

export const updateUsuarioSchema = createUsuarioSchema.partial().refine(tieneAlgunCampo, ACTUALIZAR_SIN_CAMPOS);

// Params /:id de Usuario (política común de IDs de path)
export const getUsuarioSchema = idParamsSchema;

