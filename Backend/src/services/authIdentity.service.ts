import prisma from '../config/prisma';
import type { EstadoOperativo, EstadoUsuario, Role } from '../generated/prisma';

/** Identidad vigente de un usuario autenticado: lo que se usa para autorizar el request. */
export type AuthIdentity = {
    id: number;
    email: string;
    role: Role;
    inmobiliariaId: number | null;
};

/**
 * Si la cuenta puede operar ahora (D4.1). La misma regla decide el login y cada request autenticado:
 * - solo ACTIVO: ni PENDIENTE_ACTIVACION ni INACTIVO;
 * - INMOBILIARIA, además, vinculada a una inmobiliaria que no esté dada de baja (D1). La baja no toca
 *   el estado de sus usuarios: al reactivarla vuelven a operar los que siguen ACTIVO.
 */
export function esIdentidadOperativa(usuario: {
    estado: EstadoUsuario;
    role: Role;
    inmobiliaria: { estadoOperativo: EstadoOperativo } | null;
}): boolean {
    if (usuario.estado !== 'ACTIVO') return false;
    return usuario.role !== 'INMOBILIARIA' || usuario.inmobiliaria?.estadoOperativo === 'OPERATIVO';
}

/**
 * El JWT prueba quién es el usuario; la DB dice qué puede hacer ahora.
 * Devuelve null si el usuario no existe o su cuenta no es operativa (esIdentidadOperativa): en todos
 * los casos authenticate responde el mismo 401 genérico.
 * Solo lee los campos necesarios (nunca la password).
 * El tenant sale de User.inmobiliariaId, igual que en el login. Varios usuarios de una inmobiliaria
 * comparten tenant y conservan cada uno su id y su email.
 */
export async function findAuthIdentity(userId: number): Promise<AuthIdentity | null> {
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
            id: true,
            email: true,
            role: true,
            estado: true,
            inmobiliaria: { select: { id: true, estadoOperativo: true } },
        },
    });
    if (!user || !esIdentidadOperativa(user)) return null;
    return {
        id: user.id,
        email: user.email,
        role: user.role,
        inmobiliariaId: user.inmobiliaria?.id ?? null,
    };
}
