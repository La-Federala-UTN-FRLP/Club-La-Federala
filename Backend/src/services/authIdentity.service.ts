import type { EstadoOperativo, EstadoUsuario, Prisma, Role } from '../generated/prisma';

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
 *   el estado de sus usuarios: al reactivarla pueden volver a entrar los que siguen ACTIVO.
 */
export function esIdentidadOperativa(usuario: {
    estado: EstadoUsuario;
    role: Role;
    inmobiliaria: { estadoOperativo: EstadoOperativo } | null;
}): boolean {
    if (usuario.estado !== 'ACTIVO') return false;
    return usuario.role !== 'INMOBILIARIA' || usuario.inmobiliaria?.estadoOperativo === 'OPERATIVO';
}

// Solo lo necesario para autorizar (nunca la contraseña). El tenant sale de User.inmobiliariaId, igual
// que en el login: las cuentas de una inmobiliaria comparten tenant y conservan cada una su id y email.
export const SELECT_IDENTIDAD = {
    id: true,
    email: true,
    role: true,
    estado: true,
    inmobiliaria: { select: { id: true, estadoOperativo: true } },
} satisfies Prisma.UserSelect;

export function aIdentidad(user: Prisma.UserGetPayload<{ select: typeof SELECT_IDENTIDAD }>): AuthIdentity {
    return { id: user.id, email: user.email, role: user.role, inmobiliariaId: user.inmobiliaria?.id ?? null };
}
