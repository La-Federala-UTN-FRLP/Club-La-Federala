import { z } from 'zod';
import { esPasswordDebil } from './passwordsDebiles';

// Política de contraseñas de La Federala (D4.3C, docs/architecture/identidad-y-acceso.md). Solo se aplica
// al fijar una contraseña: activación, recuperación y cambio voluntario. El login no la usa, así que las
// contraseñas que ya existían siguen entrando aunque sean más cortas.
//
// Sin reglas de composición ni vencimiento. La contraseña se usa exacta: sin trim, cambio de mayúsculas ni
// normalización Unicode, porque cualquier transformación dejaría de coincidir con hashes ya guardados.
export const PASSWORD_MIN = 12;
export const PASSWORD_MAX = 128;

// Se cuentan caracteres Unicode (puntos de código), no unidades UTF-16: un emoji cuenta uno, igual que en
// el frontend (frontend/src/lib/validations/password.js).
export const largoPassword = (password: string): number => [...password].length;

// Un texto de más de 2 × PASSWORD_MAX unidades UTF-16 tiene más de PASSWORD_MAX puntos de código: se
// descarta sin recorrerlo. El máximo acota el trabajo de Argon2id por solicitud; nunca se trunca.
export const excedeMaximo = (password: string): boolean =>
    password.length > PASSWORD_MAX * 2 || largoPassword(password) > PASSWORD_MAX;

const MENSAJE_MAXIMO = `La contraseña no puede exceder los ${PASSWORD_MAX} caracteres`;

// Una contraseña que la persona ya tiene (login, contraseña actual): sin la política, solo el máximo.
export const passwordIngresadaSchema = z.string()
    .min(1, 'La contraseña es obligatoria')
    .refine((password) => !excedeMaximo(password), MENSAJE_MAXIMO);

// Una contraseña nueva. Informa un solo problema a la vez, como el formulario del frontend.
export const passwordSchema = z.string().superRefine((password, ctx) => {
    if (excedeMaximo(password)) {
        ctx.addIssue({ code: 'custom', message: MENSAJE_MAXIMO });
    } else if (largoPassword(password) < PASSWORD_MIN) {
        ctx.addIssue({ code: 'custom', message: `La contraseña debe tener al menos ${PASSWORD_MIN} caracteres` });
    } else if (esPasswordDebil(password)) {
        ctx.addIssue({ code: 'custom', message: 'Esa contraseña es demasiado común. Elegí otra.' });
    }
});
