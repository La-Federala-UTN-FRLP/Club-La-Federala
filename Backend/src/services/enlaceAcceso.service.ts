// Enlaces de activación y recuperación de cuentas (D4.3A). Un operador emite el enlace y lo entrega por un
// medio externo; el destinatario lo usa una vez para fijar su contraseña, que nadie más conoce.
//
// La credencial (utils/credencial.ts) sale una sola vez, en la respuesta de la emisión; en la base queda su
// hash. Un enlace está vigente si no se usó, no se revocó y no venció: no hay otro estado guardado.
//
// Quién puede emitir y para qué cuenta lo decide usuario.service.
import prisma from '../config/prisma';
import type { EstadoUsuario, Prisma, TipoEnlaceAcceso } from '../generated/prisma';
import { esCredencial, generarCredencial, hashCredencial } from '../utils/credencial';
import { registrarEvento, type UsuarioActor } from './auditoriaUsuario.service';
import { esIdentidadOperativa, SELECT_IDENTIDAD } from './authIdentity.service';
import { hashPassword } from './password.service';
import { revocarSesionesDeUsuario } from './sesion.service';
import { bloquearCuentaParaCambio } from './usuarioLock';

const HORA = 60 * 60 * 1000;
export const ENLACE_RETENCION_MS = 30 * 24 * HORA;

// Para cada tipo, cuánto dura y qué estado tiene que tener la cuenta, al emitirlo y al usarlo.
export const ENLACES = {
    ACTIVACION: { duracionMs: 48 * HORA, estado: 'PENDIENTE_ACTIVACION', rechazo: 'Solo se puede activar una cuenta pendiente de activación' },
    RECUPERACION: { duracionMs: HORA / 2, estado: 'ACTIVO', rechazo: 'Solo se puede recuperar el acceso de una cuenta activa' },
} as const satisfies Record<TipoEnlaceAcceso, { duracionMs: number; estado: EstadoUsuario; rechazo: string }>;

export type EnlaceEmitido = { token: string; tipo: TipoEnlaceAcceso; expiresAt: Date };

type Cuenta = Prisma.UserGetPayload<{ select: typeof SELECT_IDENTIDAD }>;

/** Sin usar ni revocar. Uno vencido sigue abierto, pero ya no sirve. */
const ABIERTO = { consumedAt: null, revokedAt: null } satisfies Prisma.EnlaceAccesoWhereInput;
const vigente = (ahora: Date) => ({ ...ABIERTO, expiresAt: { gt: ahora } }) satisfies Prisma.EnlaceAccesoWhereInput;

/** Si, una vez usado el enlace, la cuenta podría operar: una inmobiliaria dada de baja lo impide. */
const tieneAccesoHabilitado = (cuenta: Cuenta) => esIdentidadOperativa({ ...cuenta, estado: 'ACTIVO' });
const puedeUsarlo = (tipo: TipoEnlaceAcceso, cuenta: Cuenta) =>
    cuenta.estado === ENLACES[tipo].estado && tieneAccesoHabilitado(cuenta);

async function retenerCuenta(tx: Prisma.TransactionClient, id: number, inmobiliariaId: number | null): Promise<Cuenta | null> {
    await bloquearCuentaParaCambio(tx, { id, inmobiliariaId });
    return tx.user.findUnique({ where: { id }, select: SELECT_IDENTIDAD });
}

// ─── Emisión ─────────────────────────────────────────────────────────────────

/**
 * Quién figura en la emisión. En la administración son el mismo operador: el que emite (createdById) y el
 * actor de la auditoría. En la inicialización del primer administrador no hay operador: el actor es null y
 * createdById, obligatorio, es la propia cuenta, solo como referencia técnica.
 */
type ContextoEmision = { creadoPorId: number; actor: UsuarioActor | null; detalles?: Prisma.InputJsonObject };

/**
 * Crea el enlace e invalida el anterior del mismo tipo, si había. Llamar con el lock de administración
 * tomado y la autorización resuelta. Que no puedan quedar dos abiertos lo garantiza además el índice
 * "EnlaceAcceso_abierto_key".
 */
export function crearEnlace(
    tx: Prisma.TransactionClient,
    actor: UsuarioActor,
    objetivo: { id: number; inmobiliariaId: number | null },
    tipo: TipoEnlaceAcceso,
): Promise<EnlaceEmitido> {
    return emitir(tx, { creadoPorId: actor.id, actor }, objetivo, tipo);
}

/**
 * Enlace de activación del primer administrador (scripts/inicializar-administrador). Solo lo usa ese
 * comando interno, que corre como Job con acceso directo a la base: no hay ruta HTTP que llegue acá (lo
 * comprueba tests/unit/architecture/inicializacion.guard.test.ts). Llamar con el lock de administración
 * tomado y la elegibilidad resuelta. La auditoría queda sin actor y con origen INICIALIZACION.
 */
export function crearEnlaceDeInicializacion(
    tx: Prisma.TransactionClient,
    cuenta: { id: number; inmobiliariaId: null },
): Promise<EnlaceEmitido> {
    return emitir(tx, { creadoPorId: cuenta.id, actor: null, detalles: { origen: 'INICIALIZACION' } }, cuenta, 'ACTIVACION');
}

async function emitir(
    tx: Prisma.TransactionClient,
    { creadoPorId, actor, detalles }: ContextoEmision,
    objetivo: { id: number; inmobiliariaId: number | null },
    tipo: TipoEnlaceAcceso,
): Promise<EnlaceEmitido> {
    const conflicto = (mensaje: string) => Object.assign(new Error(mensaje), { statusCode: 409 });
    // Retenida: quien esté usando un enlace de esta cuenta termina antes, o espera y lo encuentra revocado.
    const cuenta = await retenerCuenta(tx, objetivo.id, objetivo.inmobiliariaId);
    if (cuenta?.estado !== ENLACES[tipo].estado) throw conflicto(ENLACES[tipo].rechazo);
    if (!tieneAccesoHabilitado(cuenta)) throw conflicto('La inmobiliaria de la cuenta está dada de baja');

    const ahora = new Date();
    const anteriores = await tx.enlaceAcceso.updateMany({ where: { userId: cuenta.id, tipo, ...ABIERTO }, data: { revokedAt: ahora } });
    const token = generarCredencial();
    const { id: enlaceId, expiresAt } = await tx.enlaceAcceso.create({
        data: {
            userId: cuenta.id,
            tipo,
            tokenHash: hashCredencial(token),
            createdById: creadoPorId,
            createdAt: ahora,
            expiresAt: new Date(ahora.getTime() + ENLACES[tipo].duracionMs),
        },
        select: { id: true, expiresAt: true },
    });
    await registrarEvento(tx, actor, cuenta.id, 'EMISION_ENLACE', { tipo, enlaceId, reemplazaAnterior: anteriores.count > 0, ...detalles });
    return { token, tipo, expiresAt };
}

// ─── Uso ─────────────────────────────────────────────────────────────────────

/**
 * Usa el enlace para fijar la contraseña: activa la cuenta pendiente o recupera la activa. Devuelve false,
 * sin decir por qué, si el enlace no existe, es de otro tipo, venció, se revocó, ya se usó o la cuenta no
 * puede usarlo. No inicia sesión.
 *
 * Argon2id corre sin transacción ni locks y solo para un enlace que hasta ahí sirve. Como mientras tanto
 * todo pudo cambiar, después se bloquea la cuenta y se vuelve a comprobar.
 */
export async function consumirEnlace(tipo: TipoEnlaceAcceso, token: string, password: string): Promise<boolean> {
    if (!esCredencial(token)) return false;
    const enlace = await prisma.enlaceAcceso.findUnique({
        where: { tokenHash: hashCredencial(token), tipo, ...vigente(new Date()) },
        select: { id: true, createdById: true, user: { select: SELECT_IDENTIDAD } },
    });
    if (!enlace || !puedeUsarlo(tipo, enlace.user)) return false;

    const hash = await hashPassword(password);

    return prisma.$transaction(async (tx) => {
        const cuenta = await retenerCuenta(tx, enlace.user.id, enlace.user.inmobiliaria?.id ?? null);
        if (!cuenta || !puedeUsarlo(tipo, cuenta)) return false;

        const ahora = new Date();
        const { count } = await tx.enlaceAcceso.updateMany({ where: { id: enlace.id, ...vigente(ahora) }, data: { consumedAt: ahora } });
        if (count === 0) return false;

        await tx.user.update({
            where: { id: cuenta.id },
            data: { password: hash, ...(tipo === 'ACTIVACION' && { estado: 'ACTIVO', activadoAt: ahora }) },
            select: { id: true },
        });
        // Sin actor: no hay sesión que identifique a quien presentó el enlace. Queda quién lo emitió.
        await registrarEvento(tx, null, cuenta.id, tipo, { enlaceId: enlace.id, emitidoPor: enlace.createdById });
        await revocarEnlacesDeUsuario(tx, null, cuenta.id, [tipo]);
        await revocarSesionesDeUsuario(tx, null, cuenta.id, [tipo]);
        return true;
    });
}

// ─── Revocación ──────────────────────────────────────────────────────────────
// Como con las sesiones, revocar es definitivo: reactivar una cuenta o una inmobiliaria no recupera sus
// enlaces, hay que emitir otro.

/** Revoca los enlaces vigentes de una cuenta, en la transacción del cambio que lo motiva, y lo audita si había. */
export async function revocarEnlacesDeUsuario(
    tx: Prisma.TransactionClient,
    actor: UsuarioActor | null,
    userId: number,
    motivos: string[],
): Promise<number> {
    const ahora = new Date();
    const { count } = await tx.enlaceAcceso.updateMany({ where: { userId, ...vigente(ahora) }, data: { revokedAt: ahora } });
    if (count > 0) await registrarEvento(tx, actor, userId, 'REVOCACION_ENLACES', { motivos, enlaces: count });
    return count;
}

/** Ídem, para todas las cuentas de una inmobiliaria que se da de baja. */
export async function revocarEnlacesDeInmobiliaria(
    tx: Prisma.TransactionClient,
    actor: UsuarioActor,
    inmobiliariaId: number,
): Promise<void> {
    const usuarios = await tx.user.findMany({ where: { inmobiliariaId }, select: { id: true }, orderBy: { id: 'asc' } });
    for (const { id } of usuarios) await revocarEnlacesDeUsuario(tx, actor, id, ['BAJA_INMOBILIARIA']);
}

// ─── Limpieza ────────────────────────────────────────────────────────────────

/**
 * Borra los enlaces que vencieron hace más de 30 días, se hayan usado, revocado o no. Alcanza con mirar
 * expiresAt: uno vigente lo tiene en el futuro. Sus eventos de auditoría quedan.
 */
export async function eliminarEnlacesAntiguos(ahora = new Date()): Promise<number> {
    const { count } = await prisma.enlaceAcceso.deleteMany({
        where: { expiresAt: { lt: new Date(ahora.getTime() - ENLACE_RETENCION_MS) } },
    });
    return count;
}
