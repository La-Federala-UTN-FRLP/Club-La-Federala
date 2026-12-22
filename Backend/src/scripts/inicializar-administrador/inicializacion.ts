// Inicialización del primer administrador (D4.3C): crea una cuenta ADMINISTRADOR pendiente de activación,
// o reemite el enlace de la que ya está pendiente, en una base sin administradores operativos. El titular
// elige su contraseña con el flujo de activación de siempre (/activar): este comando nunca la fija.
//
// Reglas (se evalúan con los locks tomados, ver más abajo):
// - hay un administrador operativo (ACTIVO y activado)            → rechaza, no cambia nada;
// - hay más de un administrador pendiente                          → rechaza: caso ambiguo, revisar a mano;
// - hay un administrador pendiente con otro email                  → rechaza;
// - el email es de un administrador pendiente                      → reemite su enlace (revoca el anterior);
// - el email es de otra cuenta (otro rol, inactiva, ya activa)     → rechaza: no eleva privilegios ni reactiva;
// - si no                                                          → crea la cuenta y emite el enlace.
// Los administradores inactivos no cuentan para nada: no se reactivan ni se tocan.
//
// Concurrencia. Todo ocurre en una sola transacción:
// 1. bloquearAdministracionUsuarios: serializa con otra inicialización y con toda la administración de
//    cuentas (alta, edición, desactivación, reactivación y emisión de enlaces), que también lo toma.
// 2. Las filas de los administradores pendientes, con bloquearCuentaParaCambio. Usar un enlace
//    (consumirEnlace) no toma el lock de administración pero sí esa fila: así una activación simultánea
//    queda ordenada con esta transacción. Si confirma antes, la relectura del paso 3 ya ve el administrador
//    operativo; si llega después, espera y encuentra su enlace revocado (si se reemitió) o lo usa sobre la
//    cuenta que esta transacción dejó como estaba.
// 3. Recién entonces se lee y se decide. Ninguna cuenta puede volverse administrador pendiente sin el lock
//    del paso 1 (alta o reactivación), y ninguna puede volverse operativa sin una fila del paso 2.
// crearEnlace vuelve a bloquear la cuenta y exige que siga pendiente: una segunda red de seguridad.
//
// Atomicidad. Cuenta, auditoría, enlace y sobre se preparan dentro de la transacción: si algo falla, no
// queda nada. El sobre sale recién después de confirmar. Si se confirma y la salida se pierde, se vuelve a
// ejecutar con el mismo email: la cuenta sigue pendiente y se reemite su enlace (el anterior se revoca).
import type { Prisma, PrismaClient } from '../../generated/prisma';
import { registrarEvento } from '../../services/auditoriaUsuario.service';
import { crearEnlaceDeInicializacion } from '../../services/enlaceAcceso.service';
import { ADMINISTRADOR_OPERATIVO } from '../../services/usuario.service';
import { bloquearAdministracionUsuarios, bloquearCuentaParaCambio } from '../../services/usuarioLock';
import { sellarActivacion } from './contenido';
import type { EntradaInicializacion } from './entrada';

export type MotivoRechazo =
    | 'ADMINISTRADOR_OPERATIVO'
    | 'PENDIENTES_MULTIPLES'
    | 'OTRO_PENDIENTE'
    | 'EMAIL_DE_OTRA_CUENTA'
    | 'CUENTA_YA_NO_PENDIENTE';

const MENSAJES: Record<MotivoRechazo, string> = {
    ADMINISTRADOR_OPERATIVO: 'Ya hay un administrador operativo: la inicialización no corresponde. Las cuentas nuevas las crea un administrador desde Usuarios.',
    PENDIENTES_MULTIPLES: 'Hay más de un administrador pendiente de activación: revisar la base antes de continuar. No se elige uno automáticamente.',
    OTRO_PENDIENTE: 'Ya hay un administrador pendiente de activación con otro email. Para reemitir su enlace, usar ese email.',
    EMAIL_DE_OTRA_CUENTA: 'El email pertenece a una cuenta que no es un administrador pendiente: no se cambia su rol ni su estado.',
    CUENTA_YA_NO_PENDIENTE: 'La cuenta dejó de estar pendiente mientras se emitía el enlace (posiblemente se activó). Ejecutar verificar.',
};

/** La base no admite la inicialización. No se escribió nada. */
export class InicializacionRechazada extends Error {
    constructor(readonly motivo: MotivoRechazo) {
        super(MENSAJES[motivo]);
        this.name = 'InicializacionRechazada';
    }
}

const CUENTA = { id: true, email: true, username: true, role: true, estado: true } satisfies Prisma.UserSelect;
type Cuenta = Prisma.UserGetPayload<{ select: typeof CUENTA }>;
const PENDIENTE = { role: 'ADMINISTRADOR', estado: 'PENDIENTE_ACTIVACION' } satisfies Prisma.UserWhereInput;

export type Decision = { accion: 'CREAR' } | { accion: 'REEMITIR'; cuenta: Cuenta } | { accion: 'RECHAZAR'; motivo: MotivoRechazo };

export type Estado = {
    operativos: number;
    pendientes: Cuenta[];
    inactivos: number;
    /** La cuenta que ya tiene ese email, si hay. */
    existente: Cuenta | null;
};

/** Regla pura: qué corresponde hacer con este estado de la base. */
export function decidir(estado: Estado, email: string): Decision {
    if (estado.operativos > 0) return { accion: 'RECHAZAR', motivo: 'ADMINISTRADOR_OPERATIVO' };
    if (estado.pendientes.length > 1) return { accion: 'RECHAZAR', motivo: 'PENDIENTES_MULTIPLES' };
    const [pendiente] = estado.pendientes;
    if (pendiente && pendiente.email !== email) return { accion: 'RECHAZAR', motivo: 'OTRO_PENDIENTE' };
    if (estado.existente) {
        return pendiente && estado.existente.id === pendiente.id
            ? { accion: 'REEMITIR', cuenta: pendiente }
            : { accion: 'RECHAZAR', motivo: 'EMAIL_DE_OTRA_CUENTA' };
    }
    return { accion: 'CREAR' };
}

async function leerEstado(tx: Prisma.TransactionClient, email: string): Promise<Estado> {
    const [operativos, pendientes, inactivos, existente] = [
        await tx.user.count({ where: ADMINISTRADOR_OPERATIVO }),
        await tx.user.findMany({ where: PENDIENTE, select: CUENTA, orderBy: { id: 'asc' } }),
        await tx.user.count({ where: { role: 'ADMINISTRADOR', estado: 'INACTIVO' } }),
        await tx.user.findUnique({ where: { email }, select: CUENTA }),
    ];
    return { operativos, pendientes, inactivos, existente };
}

/** Pasos 1 a 3 de la cabecera: locks, y después la lectura. */
async function evaluarConLocks(tx: Prisma.TransactionClient, email: string): Promise<{ estado: Estado; decision: Decision }> {
    await bloquearAdministracionUsuarios(tx);
    const pendientes = await tx.user.findMany({ where: PENDIENTE, select: { id: true }, orderBy: { id: 'asc' } });
    // Un administrador no tiene inmobiliaria (CHECK User_rol_inmobiliaria_check).
    for (const { id } of pendientes) await bloquearCuentaParaCambio(tx, { id, inmobiliariaId: null });
    const estado = await leerEstado(tx, email);
    return { estado, decision: decidir(estado, email) };
}

export type ResultadoPublico = {
    resultado: 'CREADA' | 'REEMITIDA';
    cuentaId: number;
    expiresAt: string;
    /** En una reemisión se conserva el nombre de la cuenta; esto dice si coincide con BOOTSTRAP_ADMIN_NOMBRE. */
    nombreCoincide: boolean;
};

/**
 * Ejecuta la inicialización y devuelve lo único que puede salir: los metadatos públicos y el sobre cifrado.
 * El token no sale de esta función en claro.
 */
export async function inicializarAdministrador(
    prisma: PrismaClient,
    entrada: EntradaInicializacion,
): Promise<ResultadoPublico & { sobre: string }> {
    return prisma.$transaction(async (tx) => {
        const { decision } = await evaluarConLocks(tx, entrada.email);
        if (decision.accion === 'RECHAZAR') throw new InicializacionRechazada(decision.motivo);

        let cuenta: Cuenta;
        if (decision.accion === 'CREAR') {
            cuenta = await tx.user.create({
                data: { username: entrada.nombre, email: entrada.email, role: 'ADMINISTRADOR', estado: 'PENDIENTE_ACTIVACION', inmobiliariaId: null },
                select: CUENTA,
            });
            // Sin actor: no hay un operador autenticado. El origen distingue este alta de las de /usuarios.
            await registrarEvento(tx, null, cuenta.id, 'CREACION', { rol: cuenta.role, estado: cuenta.estado, inmobiliariaId: null, origen: 'INICIALIZACION' });
        } else {
            // Reemisión: la cuenta ya existe y su CREACION ya está auditada. No se cambia su nombre.
            cuenta = decision.cuenta;
        }

        let enlace;
        try {
            enlace = await crearEnlaceDeInicializacion(tx, { id: cuenta.id, inmobiliariaId: null });
        } catch (error) {
            // crearEnlace relee la cuenta con su fila bloqueada: si ya no está pendiente, responde 409.
            if ((error as { statusCode?: number }).statusCode === 409) throw new InicializacionRechazada('CUENTA_YA_NO_PENDIENTE');
            throw error;
        }

        // Dentro de la transacción: si sellar falla, no queda una cuenta con un enlace que nadie puede abrir.
        const sobre = sellarActivacion(entrada.clavePublica, { cuentaId: cuenta.id, email: cuenta.email, token: enlace.token, expiresAt: enlace.expiresAt });
        return {
            resultado: decision.accion === 'CREAR' ? 'CREADA' : 'REEMITIDA',
            cuentaId: cuenta.id,
            expiresAt: enlace.expiresAt.toISOString(),
            nombreCoincide: cuenta.username === entrada.nombre,
            sobre,
        };
    // La espera por el lock de administración cuenta dentro del timeout: se da margen a una operación en curso.
    }, { maxWait: 10_000, timeout: 30_000 });
}

export type Diagnostico = {
    administradoresOperativos: number;
    administradoresPendientes: number;
    administradoresInactivos: number;
    /** Rol y estado de la cuenta que ya tiene el email pedido, si hay (sin otros datos personales). */
    cuentaConEseEmail: { role: string; estado: string } | null;
    accion: 'CREAR' | 'REEMITIR' | 'RECHAZAR';
    motivo?: MotivoRechazo;
};

/**
 * Solo lectura y sin locks: qué haría inicializar ahora. Sirve para revisar las precondiciones; la decisión
 * válida es la que inicializar vuelve a tomar con los locks.
 */
export async function diagnosticar(prisma: PrismaClient, email: string): Promise<Diagnostico> {
    const estado = await prisma.$transaction((tx) => leerEstado(tx, email));
    const decision = decidir(estado, email);
    return {
        administradoresOperativos: estado.operativos,
        administradoresPendientes: estado.pendientes.length,
        administradoresInactivos: estado.inactivos,
        cuentaConEseEmail: estado.existente && { role: estado.existente.role, estado: estado.existente.estado },
        accion: decision.accion,
        ...(decision.accion === 'RECHAZAR' && { motivo: decision.motivo }),
    };
}
