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
import { idSesionVigente, listarSesionesVigentes, revocarSesionesDeUsuario, revocarSesionesPorTitular } from './sesion.service';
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
type CuentaVerificada = Prisma.UserGetPayload<{ select: typeof SELECT_VERIFICACION }>;

/** La cuenta de un pedido, tal como la leyó `authenticate` o el propio servicio. */
export type CuentaDeSesion = { id: number; inmobiliariaId: number | null };

// La sesión del pedido o la cuenta dejaron de valer: otro cambio la cerró, o la cuenta ya no puede operar.
const SESION_INVALIDA = 'SESION_INVALIDA';

/**
 * Transacción de un cambio que el titular hace sobre su cuenta o sus sesiones. Bloquea la cuenta con el
 * mismo lock que la recuperación y la desactivación, y recién entonces exige que siga operativa y que la
 * sesión del pedido siga vigente: entre `authenticate` y el bloqueo pudo cerrarla otro cambio. Así se ordena
 * con ellos, con otro cambio del titular y con el login (usuarioLock.ts), sin tomar el lock de
 * administración: no cambia rol ni estado, así que no afecta al último administrador.
 *
 * `cuenta.inmobiliariaId` es la que tenía la cuenta al leerla. Si cambió, ese cambio ya cerró sus sesiones
 * y la comprobación falla.
 */
function enTransaccionDelTitular<T>(
    cuenta: CuentaDeSesion,
    credencial: string,
    operar: (tx: Prisma.TransactionClient, vigente: { cuenta: CuentaVerificada; sesionId: number }) => Promise<T>,
): Promise<T | typeof SESION_INVALIDA> {
    return prisma.$transaction(async (tx) => {
        // Orden de locks del sistema: inmobiliaria → usuario → enlaces → sesiones.
        await bloquearCuentaParaCambio(tx, cuenta);
        const vigente = await tx.user.findUnique({ where: { id: cuenta.id }, select: SELECT_VERIFICACION });
        const sesionId = vigente && esIdentidadOperativa(vigente) ? await idSesionVigente(tx, credencial, cuenta.id) : null;
        if (!vigente || sesionId === null) return SESION_INVALIDA;
        return operar(tx, { cuenta: vigente, sesionId });
    });
}

export type ResultadoCambioPassword =
    | 'CAMBIADA'
    | 'PASSWORD_ACTUAL_INCORRECTA'
    | typeof SESION_INVALIDA
    // La sesión sigue vigente, pero la contraseña guardada ya no es la que se verificó.
    | 'CONFLICTO';

/**
 * Cambia la contraseña de la cuenta de la sesión y cierra todos sus accesos, también la sesión actual.
 * `credencial` es la de la cookie con la que se autenticó el request.
 *
 * Igual que el login y el uso de un enlace, Argon2id (verificar la actual y calcular la nueva) corre sin
 * transacción ni locks. Después se bloquea la cuenta y se vuelve a comprobar todo (enTransaccionDelTitular).
 */
export async function cambiarPassword(
    userId: number,
    credencial: string,
    { passwordActual, passwordNueva }: { passwordActual: string; passwordNueva: string },
): Promise<ResultadoCambioPassword> {
    const leida = await prisma.user.findUnique({ where: { id: userId }, select: SELECT_VERIFICACION });
    if (!leida || !esIdentidadOperativa(leida)) return SESION_INVALIDA;
    if (!(await verificarPassword(passwordActual, leida.password))) return 'PASSWORD_ACTUAL_INCORRECTA';

    const hash = await hashPassword(passwordNueva);

    // Un login, una recuperación, otro cambio de contraseña o una desactivación que confirmó primero ya cerró
    // esta sesión: no se escribe nada.
    return enTransaccionDelTitular(
        { id: userId, inmobiliariaId: leida.inmobiliaria?.id ?? null },
        credencial,
        async (tx, { cuenta }): Promise<ResultadoCambioPassword> => {
            // La verificación de arriba vale solo para el hash que se leyó.
            if (cuenta.password !== leida.password) return 'CONFLICTO';

            const actor = { id: userId };
            await tx.user.update({ where: { id: userId }, data: { password: hash }, select: { id: true } });
            await registrarEvento(tx, actor, userId, 'CAMBIO_PASSWORD', { origen: 'TITULAR' });
            await revocarEnlacesDeUsuario(tx, actor, userId, ['CAMBIO_PASSWORD']);
            await revocarSesionesDeUsuario(tx, actor, userId, ['CAMBIO_PASSWORD']);
            return 'CAMBIADA';
        },
    );
}

// ─── Sesiones propias ────────────────────────────────────────────────────────

export type SesionPropia = Awaited<ReturnType<typeof listarSesionesVigentes>>[number];

/**
 * Las sesiones vigentes de la cuenta, la del pedido marcada como `actual`. null si la del pedido ya no
 * está entre ellas: `authenticate` la acaba de validar, así que se cerró en el medio.
 */
export async function listarSesiones(userId: number, credencial: string): Promise<SesionPropia[] | null> {
    const sesiones = await listarSesionesVigentes(userId, credencial);
    return sesiones.some((s) => s.actual) ? sesiones : null;
}

export type ResultadoRevocarSesion =
    | 'REVOCADA'
    // Era de la cuenta, pero ya estaba cerrada o vencida: no hay nada que hacer y no se audita.
    | 'YA_CERRADA'
    // No existe o es de otra cuenta: se responde igual, para no revelar que existe.
    | 'NO_ENCONTRADA'
    // La del pedido se cierra con el logout, que además borra la cookie.
    | 'SESION_ACTUAL'
    | typeof SESION_INVALIDA;

/** Cierra una sesión de la cuenta, distinta de la del pedido. Repetirla responde YA_CERRADA. */
export function revocarSesionPropia(cuenta: CuentaDeSesion, credencial: string, sesionId: number): Promise<ResultadoRevocarSesion> {
    return enTransaccionDelTitular(cuenta, credencial, async (tx, { sesionId: actual }): Promise<ResultadoRevocarSesion> => {
        if (sesionId === actual) return 'SESION_ACTUAL';
        const propia = await tx.sesion.findFirst({ where: { id: sesionId, userId: cuenta.id }, select: { id: true } });
        if (!propia) return 'NO_ENCONTRADA';
        return (await revocarSesionesPorTitular(tx, cuenta.id, { sesionId })) > 0 ? 'REVOCADA' : 'YA_CERRADA';
    });
}

/** Cierra todas las sesiones vigentes de la cuenta menos la del pedido. Devuelve cuántas cerró. */
export function revocarOtrasSesiones(cuenta: CuentaDeSesion, credencial: string): Promise<number | typeof SESION_INVALIDA> {
    return enTransaccionDelTitular(cuenta, credencial, (tx, { sesionId }) =>
        revocarSesionesPorTitular(tx, cuenta.id, { exceptoSesionId: sesionId }));
}
