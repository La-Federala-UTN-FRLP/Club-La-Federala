import type { AccionAuditoriaUsuario, Prisma } from '../generated/prisma';

export type UsuarioActor = { id: number };

// Va en la misma transacción que el cambio: si la operación se revierte, el evento también.
// `detalles` lleva solo valores anteriores y nuevos; nunca contraseñas, hashes ni credenciales.
export async function registrarEvento(
    tx: Prisma.TransactionClient,
    actor: UsuarioActor,
    targetUserId: number,
    accion: AccionAuditoriaUsuario,
    detalles?: Prisma.InputJsonObject,
): Promise<void> {
    await tx.auditoriaUsuario.create({ data: { actorId: actor.id, targetUserId, accion, detalles } });
}
