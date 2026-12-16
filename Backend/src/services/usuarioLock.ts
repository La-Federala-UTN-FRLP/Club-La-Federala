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
// La baja de una inmobiliaria también lo toma, porque cierra las sesiones (D4.2A) y revoca los enlaces
// (D4.3A) de todas sus cuentas.
//
// Orden de bloqueos: administración de usuarios → inmobiliaria → usuario → enlaces → sesiones. El login y
// el uso de un enlace no toman el primero, pero respetan el orden de los demás.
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

/**
 * Retiene la cuenta, y la inmobiliaria que tenía al leerla, mientras se crea una sesión (D4.2A). FOR SHARE
 * choca con cualquier UPDATE de esas filas, así que login y cambio administrativo se ordenan:
 * - el cambio confirma primero: el login espera, relee la cuenta ya cambiada y no crea la sesión;
 * - el login confirma primero: el cambio espera y después revoca también esa sesión.
 * Dos logins de la misma cuenta no se bloquean entre sí.
 */
export async function bloquearCuentaParaSesion(
  tx: Prisma.TransactionClient,
  cuenta: { id: number; inmobiliariaId: number | null },
): Promise<void> {
  if (cuenta.inmobiliariaId !== null) {
    await tx.$queryRaw`SELECT "id" FROM "Inmobiliaria" WHERE "id" = ${cuenta.inmobiliariaId} FOR SHARE`;
  }
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${cuenta.id} FOR SHARE`;
}

/**
 * Ídem, para quien va a cambiar la cuenta según su estado: emitir o usar un enlace y desactivar (D4.3A).
 * Usar un enlace no toma el lock de administración, así que es esta fila la que lo ordena con esos cambios,
 * con otro uso simultáneo y con el login. Es el modo que ya toma un UPDATE, pero antes de leer. No usa
 * FOR UPDATE, que además frenaría a quien solo referencia la cuenta, como la auditoría o un archivo subido.
 */
export async function bloquearCuentaParaCambio(
  tx: Prisma.TransactionClient,
  cuenta: { id: number; inmobiliariaId: number | null },
): Promise<void> {
  if (cuenta.inmobiliariaId !== null) {
    await tx.$queryRaw`SELECT "id" FROM "Inmobiliaria" WHERE "id" = ${cuenta.inmobiliariaId} FOR SHARE`;
  }
  await tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${cuenta.id} FOR NO KEY UPDATE`;
}
