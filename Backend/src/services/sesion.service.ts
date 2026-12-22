// Sesiones opacas persistidas (D4.2A). PostgreSQL es la única fuente de verdad: no hay caché, así que
// una revocación rige desde el siguiente request.
//
// La credencial (utils/credencial.ts) solo viaja en la cookie; en la base queda su hash.
//
// Los plazos se calculan con el reloj de la aplicación, tanto al escribir como al comparar.
import prisma from '../config/prisma';
import type { Prisma } from '../generated/prisma';
import { aIdentidad, esIdentidadOperativa, SELECT_IDENTIDAD, type AuthIdentity } from './authIdentity.service';
import { registrarEvento, type UsuarioActor } from './auditoriaUsuario.service';
import { esCredencial, generarCredencial, hashCredencial } from '../utils/credencial';

const MINUTO = 60 * 1000;
export const SESION_DURACION_MS = 12 * 60 * MINUTO;
export const SESION_INACTIVIDAD_MS = 30 * MINUTO;
// La actividad se escribe como máximo una vez por minuto. Por eso una sesión puede vencer hasta un
// minuto antes de cumplir 30 minutos desde el último request, y nunca después.
export const SESION_ACTIVIDAD_INTERVALO_MS = MINUTO;
export const SESION_RETENCION_MS = 30 * 24 * 60 * MINUTO;

const antes = (ahora: Date, ms: number) => new Date(ahora.getTime() - ms);

/** Condición única de vigencia: la usan la validación y la renovación de actividad. */
const vigente = (ahora: Date) => ({
    revokedAt: null,
    expiresAt: { gt: ahora },
    lastActivityAt: { gt: antes(ahora, SESION_INACTIVIDAD_MS) },
}) satisfies Prisma.SesionWhereInput;

/**
 * Crea la sesión y devuelve la credencial, que no se puede volver a obtener. `dispositivo` es la etiqueta
 * orientativa de utils/dispositivo.ts, nunca el User-Agent.
 */
export async function crearSesion(
    tx: Prisma.TransactionClient,
    userId: number,
    { dispositivo = null, ahora = new Date() }: { dispositivo?: string | null; ahora?: Date } = {},
): Promise<string> {
    const credencial = generarCredencial();
    await tx.sesion.create({
        data: {
            userId,
            tokenHash: hashCredencial(credencial),
            createdAt: ahora,
            lastActivityAt: ahora,
            expiresAt: new Date(ahora.getTime() + SESION_DURACION_MS),
            dispositivo,
        },
    });
    return credencial;
}

/**
 * Identidad vigente de quien presenta la credencial, o null si la sesión no existe, se revocó, venció o
 * su cuenta ya no puede operar. Rol e inmobiliaria salen de la base en cada llamada.
 */
export async function validarSesion(
    credencial: string,
    { renovarActividad = true, ahora = new Date() }: { renovarActividad?: boolean; ahora?: Date } = {},
): Promise<AuthIdentity | null> {
    if (!esCredencial(credencial)) return null;
    const sesion = await prisma.sesion.findUnique({
        where: { tokenHash: hashCredencial(credencial), ...vigente(ahora) },
        select: { id: true, lastActivityAt: true, user: { select: SELECT_IDENTIDAD } },
    });
    if (!sesion || !esIdentidadOperativa(sesion.user)) return null;

    const renovarDesde = antes(ahora, SESION_ACTIVIDAD_INTERVALO_MS);
    if (renovarActividad && sesion.lastActivityAt <= renovarDesde) {
        // Condicional: de varios requests simultáneos escribe uno, y una sesión que se revocó o venció
        // después de leerla no cambia.
        await prisma.sesion.updateMany({
            where: { AND: [{ id: sesion.id }, vigente(ahora), { lastActivityAt: { lte: renovarDesde } }] },
            data: { lastActivityAt: ahora },
        });
    }
    return aIdentidad(sesion.user);
}

/**
 * Id de la sesión de esa credencial si sigue vigente y es de esa cuenta; si no, null. Para volver a
 * comprobarla dentro de la transacción de un cambio, con la cuenta ya bloqueada: entre `authenticate` y el
 * bloqueo pudo cerrarse.
 */
export async function idSesionVigente(
    tx: Prisma.TransactionClient,
    credencial: string,
    userId: number,
    ahora = new Date(),
): Promise<number | null> {
    if (!esCredencial(credencial)) return null;
    const sesion = await tx.sesion.findFirst({ where: { tokenHash: hashCredencial(credencial), userId, ...vigente(ahora) }, select: { id: true } });
    return sesion?.id ?? null;
}

/** Las sesiones vigentes de una cuenta, la más reciente primero, con el id de la que presenta la credencial. */
export async function listarSesionesVigentes(userId: number, credencial: string, ahora = new Date()) {
    const tokenHash = hashCredencial(credencial);
    const sesiones = await prisma.sesion.findMany({
        where: { userId, ...vigente(ahora) },
        select: { id: true, tokenHash: true, createdAt: true, lastActivityAt: true, expiresAt: true, dispositivo: true },
        orderBy: [{ lastActivityAt: 'desc' }, { id: 'desc' }],
    });
    // Campo por campo: el hash no sale de acá.
    return sesiones.map((s) => ({
        id: s.id,
        createdAt: s.createdAt,
        lastActivityAt: s.lastActivityAt,
        expiresAt: s.expiresAt,
        // Lo que ocurra primero: el plazo total o la inactividad, contada desde la última actividad registrada.
        venceAt: new Date(Math.min(s.expiresAt.getTime(), s.lastActivityAt.getTime() + SESION_INACTIVIDAD_MS)),
        dispositivo: s.dispositivo,
        actual: s.tokenHash === tokenHash,
    }));
}

// ─── Revocación ──────────────────────────────────────────────────────────────
// Revocar es definitivo: nada vuelve revokedAt a null, así que reactivar una cuenta o una inmobiliaria
// no recupera sus sesiones anteriores.

/** Cierra la sesión de esa credencial. No hace nada si no existe o ya estaba cerrada. */
export async function revocarSesion(credencial: string, db: Prisma.TransactionClient = prisma): Promise<void> {
    if (!esCredencial(credencial)) return;
    await db.sesion.updateMany({
        where: { tokenHash: hashCredencial(credencial), revokedAt: null },
        data: { revokedAt: new Date() },
    });
}

/**
 * Cierra todas las sesiones de una cuenta y lo audita si había alguna sin cerrar. Va en la transacción del
 * cambio que lo motiva, con el lock de administración tomado o con la cuenta bloqueada (usuarioLock.ts).
 * `actor` es null cuando la cierra quien recuperó la cuenta con un enlace.
 */
export async function revocarSesionesDeUsuario(
    tx: Prisma.TransactionClient,
    actor: UsuarioActor | null,
    userId: number,
    motivos: string[],
): Promise<void> {
    const { count } = await tx.sesion.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    if (count > 0) await registrarEvento(tx, actor, userId, 'REVOCACION_SESIONES', { motivos, sesiones: count });
}

/**
 * Cierra sesiones de una cuenta a pedido de su titular (D4.3C): una (`sesionId`) o todas menos la actual
 * (`exceptoSesionId`). Devuelve cuántas cerró y lo audita si fue alguna. Va en la transacción que bloqueó la
 * cuenta (cuenta.service), como `revocarSesionesDeUsuario`.
 *
 * Solo toca las vigentes, que son las que el titular ve en su lista: una vencida ya no sirve, y cerrarla no
 * cuenta como una revocación. Es condicional, así que dos pedidos simultáneos no cierran ni auditan dos veces.
 */
export async function revocarSesionesPorTitular(
    tx: Prisma.TransactionClient,
    userId: number,
    alcance: { sesionId: number } | { exceptoSesionId: number },
    ahora = new Date(),
): Promise<number> {
    const una = 'sesionId' in alcance;
    const { count } = await tx.sesion.updateMany({
        where: { userId, id: una ? alcance.sesionId : { not: alcance.exceptoSesionId }, ...vigente(ahora) },
        data: { revokedAt: ahora },
    });
    if (count > 0) {
        await registrarEvento(tx, { id: userId }, userId, 'REVOCACION_SESIONES', {
            motivos: [una ? 'CIERRE_POR_TITULAR' : 'CIERRE_OTRAS_POR_TITULAR'],
            sesiones: count,
        });
    }
    return count;
}

/** Ídem `revocarSesionesDeUsuario`, para todas las cuentas de una inmobiliaria que se da de baja. */
export async function revocarSesionesDeInmobiliaria(
    tx: Prisma.TransactionClient,
    actor: UsuarioActor,
    inmobiliariaId: number,
): Promise<void> {
    const usuarios = await tx.user.findMany({ where: { inmobiliariaId }, select: { id: true }, orderBy: { id: 'asc' } });
    for (const { id } of usuarios) await revocarSesionesDeUsuario(tx, actor, id, ['BAJA_INMOBILIARIA']);
}

// ─── Limpieza ────────────────────────────────────────────────────────────────

/**
 * Borra las sesiones que vencieron hace más de 30 días. Alcanza con mirar expiresAt: una sesión activa
 * siempre lo tiene en el futuro, y una revocada lo tiene como mucho 12 horas después de su revocación.
 */
export async function eliminarSesionesAntiguas(ahora = new Date()): Promise<number> {
    const { count } = await prisma.sesion.deleteMany({ where: { expiresAt: { lt: antes(ahora, SESION_RETENCION_MS) } } });
    return count;
}
