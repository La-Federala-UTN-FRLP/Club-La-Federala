import { z } from 'zod';
import { idParamsSchema } from './params.validation';
import { passwordIngresadaSchema, passwordSchema } from './password.validation';
import { createUsuarioSchema } from './usuario.validation';

// La cuenta propia (D4.3C). Los dos bodies son estrictos: un campo de más responde 400 en lugar de
// ignorarse, para que quien intente cambiar email, rol, inmobiliaria o estado desde acá sepa que no se
// aplicó. Esos cambios son de la administración (/usuarios).
const soloCampos = (permitidos: string) => ({
    error: (issue: { code?: string }) => (issue.code === 'unrecognized_keys' ? `Solo se puede enviar ${permitidos}` : undefined),
});

// Misma regla del nombre visible que la administración de usuarios.
export const perfilSchema = z.strictObject({ username: createUsuarioSchema.shape.username }, soloCampos('username'));

export const cambioPasswordSchema = z.strictObject({
    // La actual se compara con el hash guardado: no se le aplica la política, que pudo cambiar después.
    passwordActual: passwordIngresadaSchema,
    passwordNueva: passwordSchema,
}, soloCampos('passwordActual y passwordNueva'))
    // Se comparan los dos textos recibidos, sin calcular Argon2id: no revela nada de la contraseña guardada.
    .refine(({ passwordActual, passwordNueva }) => passwordActual !== passwordNueva, {
        path: ['passwordNueva'],
        message: 'La contraseña nueva tiene que ser distinta de la actual',
    });

export const sesionPropiaParamsSchema = idParamsSchema;
