import type { AccionAuditoriaUsuario, Prisma } from '../generated/prisma';

export type UsuarioActor = { id: number };

// Va en la misma transacción que el cambio: si la operación se revierte, el evento también.
// `detalles` lleva solo lo necesario para entender el cambio; nunca contraseñas, hashes, credenciales ni enlaces.
// `actor` es el operador autenticado, o null si la operación la hizo quien presentó un enlace, sin sesión.
export async function registrarEvento(
    tx: Prisma.TransactionClient,
    actor: UsuarioActor | null,
    targetUserId: number,
    accion: AccionAuditoriaUsuario,
    detalles?: Prisma.InputJsonObject,
): Promise<void> {
    await tx.auditoriaUsuario.create({ data: { actorId: actor?.id ?? null, targetUserId, accion, detalles } });
}
