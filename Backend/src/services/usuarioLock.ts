// src/services/usuarioLock.ts
// Punto de serialización de la administración de cuentas (D4.1, AI-070).
//
// Crear, editar, desactivar y reactivar usuarios toman primero este lock transaccional y recién
// después leen y deciden. Hace falta un lock común, y no solo el de la fila del usuario, porque la
// regla "queda al menos un administrador operativo" depende del conjunto: dos administradores que se
// desactivan entre sí tocan filas distintas y, sin esto, cada uno vería al otro todavía activo.
// Con READ COMMITTED (el nivel por defecto), cada consulta posterior al lock ve lo ya confirmado por la
// operación anterior: por eso el rol del actor, el del objetivo y la cantidad de administradores se
// leen siempre después de tomarlo.
//
// Se libera solo al terminar la transacción. Es un lock de PostgreSQL: vale entre instancias del
// backend. La administración de cuentas es esporádica, así que serializarla no tiene costo práctico.
//
// Orden de bloqueos: administración de usuarios → inmobiliaria → usuario. La baja de una inmobiliaria
// solo toma su propia fila, así que no puede formar un ciclo con una vinculación.
import { EstadoOperativo, Prisma } from '../generated/prisma';

// Clave arbitraria y fija; no debe reutilizarse para otro advisory lock.
const CLAVE_ADMINISTRACION_USUARIOS = 402403;

export async function bloquearAdministracionUsuarios(tx: Prisma.TransactionClient): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(${CLAVE_ADMINISTRACION_USUARIOS}::bigint)`;
}

/**
 * Lee la inmobiliaria a vincular y retiene su estado hasta el final de la transacción. FOR SHARE choca
 * con el UPDATE de la baja: si la baja confirma primero, acá se lee ELIMINADO; si la vinculación llega
 * primero, la baja espera y la asociación se conserva.
 */
export async function bloquearInmobiliariaParaVincular(
  tx: Prisma.TransactionClient,
  inmobiliariaId: number,
): Promise<{ estadoOperativo: EstadoOperativo } | null> {
  const [inmobiliaria] = await tx.$queryRaw<Array<{ estadoOperativo: EstadoOperativo }>>`
    SELECT "estadoOperativo" FROM "Inmobiliaria" WHERE "id" = ${inmobiliariaId} FOR SHARE`;
  return inmobiliaria ?? null;
}
