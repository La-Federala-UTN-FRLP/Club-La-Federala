// La cuenta propia (D4.3C): lo que cualquier usuario autenticado puede cambiar de sí mismo. La cuenta es
// siempre la de la sesión (req.user.id); ninguna operación recibe el id de otra.
//
// Email, rol, inmobiliaria y estado no se cambian por acá: son de la administración (usuario.service).
import prisma from '../config/prisma';
import type { Prisma } from '../generated/prisma';
import type { AuthUser } from '../types/auth.types';
import { obtenerUsuarioAutenticado } from './auth.service';
import { registrarEvento } from './auditoriaUsuario.service';
import { esIdentidadOperativa, SELECT_IDENTIDAD } from './authIdentity.service';
import { revocarEnlacesDeUsuario } from './enlaceAcceso.service';
import { hashPassword, verificarPassword } from './password.service';
import { esSesionVigente, revocarSesionesDeUsuario } from './sesion.service';
import { bloquearCuentaParaCambio } from './usuarioLock';

/**
 * Cambia el nombre visible. Devuelve la identidad pública de /auth/me, o null si la cuenta ya no existe.
 *
 * Sin lock ni auditoría (AI-070): el nombre no identifica a nadie ni participa de ninguna regla, así que
 * no cierra sesiones ni revoca enlaces. Si la administración lo cambia a la vez, queda el último.
 */
export async function actualizarPerfil(userId: number, { username }: { username: string }): Promise<AuthUser | null> {
    const { count } = await prisma.user.updateMany({ where: { id: userId }, data: { username } });
    return count === 0 ? null : obtenerUsuarioAutenticado(userId);
}

const SELECT_VERIFICACION = { ...SELECT_IDENTIDAD, password: true } satisfies Prisma.UserSelect;

export type ResultadoCambioPassword =
    | 'CAMBIADA'
    | 'PASSWORD_ACTUAL_INCORRECTA'
    // La sesión o la cuenta dejaron de valer: otro cambio la cerró, o la cuenta ya no puede operar.
    | 'SESION_INVALIDA'
    // La sesión sigue vigente, pero la contraseña guardada ya no es la que se verificó.
    | 'CONFLICTO';

/**
 * Cambia la contraseña de la cuenta de la sesión y cierra todos sus accesos, también la sesión actual.
 * `credencial` es la de la cookie con la que se autenticó el request.
 *
 * Igual que el login y el uso de un enlace, Argon2id (verificar la actual y calcular la nueva) corre sin
 * transacción ni locks. Después se bloquea la cuenta con el mismo lock que la recuperación y la
 * desactivación, y se vuelve a comprobar todo: así este cambio se ordena con ellos y con el login, sin
 * tomar el lock de administración (no cambia rol ni estado, así que no afecta al último administrador).
 */
export async function cambiarPassword(
    userId: number,
    credencial: string,
    { passwordActual, passwordNueva }: { passwordActual: string; passwordNueva: string },
): Promise<ResultadoCambioPassword> {
    const leida = await prisma.user.findUnique({ where: { id: userId }, select: SELECT_VERIFICACION });
    if (!leida || !esIdentidadOperativa(leida)) return 'SESION_INVALIDA';
    if (!(await verificarPassword(passwordActual, leida.password))) return 'PASSWORD_ACTUAL_INCORRECTA';

    const hash = await hashPassword(passwordNueva);

    return prisma.$transaction(async (tx) => {
        // Orden de locks del sistema: inmobiliaria → usuario → enlaces → sesiones.
        await bloquearCuentaParaCambio(tx, { id: userId, inmobiliariaId: leida.inmobiliaria?.id ?? null });
        const vigente = await tx.user.findUnique({ where: { id: userId }, select: SELECT_VERIFICACION });
        // Un login, una recuperación, otro cambio de contraseña o una desactivación que confirmó primero ya
        // cerró esta sesión: no se escribe nada.
        if (!vigente || !esIdentidadOperativa(vigente) || !(await esSesionVigente(tx, credencial, userId))) return 'SESION_INVALIDA';
        // La verificación de arriba vale solo para el hash que se leyó.
        if (vigente.password !== leida.password) return 'CONFLICTO';

        const actor = { id: userId };
        await tx.user.update({ where: { id: userId }, data: { password: hash }, select: { id: true } });
        await registrarEvento(tx, actor, userId, 'CAMBIO_PASSWORD', { origen: 'TITULAR' });
        await revocarEnlacesDeUsuario(tx, actor, userId, ['CAMBIO_PASSWORD']);
        await revocarSesionesDeUsuario(tx, actor, userId, ['CAMBIO_PASSWORD']);
        return 'CAMBIADA';
    });
}
