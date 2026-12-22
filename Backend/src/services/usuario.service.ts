import prisma from '../config/prisma';
import type { Rol, UserData, PostUsuarioRequest, PostUsuarioResponse, PutUsuarioRequest, PutUsuarioResponse } from '../types/interfacesCCLF';
import { AccionAuditoriaUsuario, EstadoUsuario, Prisma, TipoEnlaceAcceso } from '../generated/prisma';
import { assertInmobiliariaOperativa } from '../utils/inmobiliaria.utils';
import { bloquearAdministracionUsuarios, bloquearCuentaParaCambio, bloquearInmobiliariaParaVincular } from './usuarioLock';
import { registrarEvento, type UsuarioActor } from './auditoriaUsuario.service';
import { crearEnlace, revocarEnlacesDeUsuario, type EnlaceEmitido } from './enlaceAcceso.service';
import { revocarSesionesDeUsuario } from './sesion.service';

// Lo único que sale de este servicio: una selección explícita, para que un campo sensible nuevo del
// modelo (la contraseña hoy, otros secretos mañana) no llegue a la API por omisión.
// El estadoOperativo de la inmobiliaria permite mostrar que la cuenta no puede entrar aunque esté ACTIVO
// (RN-010: la baja de la inmobiliaria corta el acceso sin cambiar el estado de la cuenta).
const USUARIO_PUBLICO = {
    id: true,
    username: true,
    email: true,
    role: true,
    estado: true,
    createdAt: true,
    inmobiliaria: { select: { id: true, nombre: true, estadoOperativo: true } },
} satisfies Prisma.UserSelect;

// Lo que se necesita del usuario objetivo para decidir.
const USUARIO_A_DECIDIR = {
    id: true,
    role: true,
    email: true,
    estado: true,
    activadoAt: true,
    inmobiliariaId: true,
} satisfies Prisma.UserSelect;
type UsuarioADecidir = Prisma.UserGetPayload<{ select: typeof USUARIO_A_DECIDIR }>;

function errorHttp(statusCode: number, message: string): Error {
    return Object.assign(new Error(message), { statusCode });
}

// ==============================
// Consultas
// ==============================

// obtener todos los usuarios (listado completo: no hay paginación y un tope fijo ocultaba usuarios)
export async function getAllUsers(): Promise<UserData[]> {
    return prisma.user.findMany({ orderBy: { id: 'asc' }, select: USUARIO_PUBLICO });
}

export async function getUsuarioById(id: number): Promise<UserData> {
    const usuario = await prisma.user.findUnique({ where: { id }, select: USUARIO_PUBLICO });
    if (!usuario) throw errorHttp(404, 'Usuario no encontrado');
    return usuario;
}

// ==============================
// Autorización
// ==============================
// La ruta deja pasar a ADMINISTRADOR y GESTOR. ADMINISTRADOR administra cualquier cuenta; GESTOR,
// solo las de estos roles: ni las que ya tienen otro rol, ni asignando otro rol.
const ROLES_QUE_ADMINISTRA_GESTOR: readonly Rol[] = ['TECNICO', 'INMOBILIARIA'];

/**
 * Rol vigente del actor, releído con el lock tomado: entre la autenticación y la operación, otra
 * administración pudo degradarlo o desactivarlo.
 */
async function leerRolVigenteDelActor(tx: Prisma.TransactionClient, actor: UsuarioActor): Promise<Rol> {
    const vigente = await tx.user.findUnique({ where: { id: actor.id }, select: { role: true, estado: true } });
    if (vigente?.estado !== 'ACTIVO' || (vigente.role !== 'ADMINISTRADOR' && vigente.role !== 'GESTOR')) {
        throw errorHttp(403, 'No tienes permisos para esta acción');
    }
    return vigente.role;
}

function assertPuedeAsignarRol(rolActor: Rol, rolSolicitado: Rol): void {
    if (rolActor !== 'ADMINISTRADOR' && !ROLES_QUE_ADMINISTRA_GESTOR.includes(rolSolicitado)) {
        throw errorHttp(403, `Solo un ADMINISTRADOR puede asignar el rol ${rolSolicitado}`);
    }
}

function assertPuedeAdministrar(rolActor: Rol, objetivo: { role: Rol }): void {
    if (rolActor !== 'ADMINISTRADOR' && !ROLES_QUE_ADMINISTRA_GESTOR.includes(objetivo.role)) {
        throw errorHttp(403, `Solo un ADMINISTRADOR puede administrar una cuenta ${objetivo.role}`);
    }
}

// ==============================
// Reglas de la cuenta
// ==============================

/**
 * Inmobiliaria que corresponde al rol: obligatoria para INMOBILIARIA e incompatible con los demás.
 * `actual` es la que ya tenía la cuenta; al dejar de ser INMOBILIARIA se desvincula sola.
 */
function resolverInmobiliaria(rol: Rol, solicitada: number | null | undefined, actual: number | null): number | null {
    if (rol !== 'INMOBILIARIA') {
        if (solicitada != null) throw errorHttp(400, 'Solo un usuario con rol INMOBILIARIA puede tener una inmobiliaria asociada');
        return null;
    }
    const inmobiliariaId = solicitada === undefined ? actual : solicitada;
    if (inmobiliariaId == null) throw errorHttp(400, 'Un usuario con rol INMOBILIARIA debe tener una inmobiliaria asociada');
    return inmobiliariaId;
}

async function assertInmobiliariaVinculable(tx: Prisma.TransactionClient, inmobiliariaId: number): Promise<void> {
    const inmobiliaria = await bloquearInmobiliariaParaVincular(tx, inmobiliariaId);
    if (!inmobiliaria) throw errorHttp(404, 'Inmobiliaria no encontrada');
    assertInmobiliariaOperativa(inmobiliaria);
}

// El email identifica a la cuenta también cuando está inactiva: no se reutiliza para otra identidad.
async function assertEmailDisponible(tx: Prisma.TransactionClient, email: string): Promise<void> {
    if (await tx.user.findUnique({ where: { email }, select: { id: true } })) {
        throw errorHttp(409, 'Email ya registrado');
    }
}

// También la usa la inicialización del primer administrador (scripts/inicializar-administrador).
export const ADMINISTRADOR_OPERATIVO = { role: 'ADMINISTRADOR', estado: 'ACTIVO', activadoAt: { not: null } } satisfies Prisma.UserWhereInput;

const esAdministradorOperativo = (u: Pick<UsuarioADecidir, 'role' | 'estado' | 'activadoAt'>): boolean =>
    u.role === 'ADMINISTRADOR' && u.estado === 'ACTIVO' && u.activadoAt !== null;

/**
 * Debe llamarse con el lock de administración tomado y antes de escribir, en toda operación que cambie
 * el rol o el estado de una cuenta. Solo actúa si el cambio le quita a la cuenta la condición de
 * administrador operativo: una base todavía sin administradores no bloquea nada.
 */
async function assertQuedaAdministradorOperativo(
    tx: Prisma.TransactionClient,
    objetivo: UsuarioADecidir,
    cambio: { role?: Rol; estado?: EstadoUsuario },
): Promise<void> {
    if (!esAdministradorOperativo(objetivo) || esAdministradorOperativo({ ...objetivo, ...cambio })) return;
    const otros = await tx.user.count({ where: { ...ADMINISTRADOR_OPERATIVO, id: { not: objetivo.id } } });
    if (otros === 0) throw errorHttp(409, 'Debe quedar al menos un ADMINISTRADOR activo en el sistema');
}

// ==============================
// Administración
// ==============================

/** Toda escritura de cuentas pasa por acá: serializa, y autoriza con el rol vigente del actor. */
function administrar<T>(actor: UsuarioActor, operacion: (tx: Prisma.TransactionClient, rolActor: Rol) => Promise<T>): Promise<T> {
    return prisma.$transaction(async (tx) => {
        await bloquearAdministracionUsuarios(tx);
        return operacion(tx, await leerRolVigenteDelActor(tx, actor));
    });
}

async function leerObjetivo(tx: Prisma.TransactionClient, rolActor: Rol, id: number): Promise<UsuarioADecidir> {
    const objetivo = await tx.user.findUnique({ where: { id }, select: USUARIO_A_DECIDIR });
    if (!objetivo) throw errorHttp(404, 'Usuario no encontrado');
    assertPuedeAdministrar(rolActor, objetivo);
    return objetivo;
}

/** Enlaces y sesiones dejan de valer juntos: los abrió una identidad que ya no es la misma. */
async function cerrarAccesos(tx: Prisma.TransactionClient, actor: UsuarioActor, id: number, motivos: AccionAuditoriaUsuario[]): Promise<void> {
    await revocarEnlacesDeUsuario(tx, actor, id, motivos);
    await revocarSesionesDeUsuario(tx, actor, id, motivos);
}

/**
 * Crear usuario. La cuenta nace PENDIENTE_ACTIVACION y sin contraseña: la elige su titular con un enlace
 * de activación (emitirEnlace). Quien la crea nunca la conoce.
 */
export async function createUser(req: PostUsuarioRequest, actor: UsuarioActor): Promise<PostUsuarioResponse> {
    const email = req.email.toLowerCase().trim();
    const usuario = await administrar(actor, async (tx, rolActor) => {
        assertPuedeAsignarRol(rolActor, req.rol);
        const inmobiliariaId = resolverInmobiliaria(req.rol, req.inmobiliariaId, null);
        await assertEmailDisponible(tx, email);
        if (inmobiliariaId !== null) await assertInmobiliariaVinculable(tx, inmobiliariaId);

        const creado = await tx.user.create({
            data: {
                username: req.username.trim(),
                email,
                role: req.rol,
                inmobiliariaId,
                estado: 'PENDIENTE_ACTIVACION',
            },
            select: USUARIO_PUBLICO,
        });
        await registrarEvento(tx, actor, creado.id, 'CREACION', { rol: creado.role, estado: creado.estado, inmobiliariaId });
        return creado;
    });
    return { usuario, message: 'Usuario creado con éxito' };
}

/**
 * Actualizar usuario. Solo los campos del contrato llegan a Prisma (el rol público `rol` se persiste
 * como role). El estado y la contraseña no se cambian por acá: tienen sus propias operaciones.
 *
 * Cambiar rol, email o inmobiliaria cierra todas las sesiones de la cuenta y revoca sus enlaces, también si
 * es la de quien hace el cambio. Cambiar solo el nombre visible, no.
 */
export async function updateUser(id: number, req: PutUsuarioRequest, actor: UsuarioActor): Promise<PutUsuarioResponse> {
    const user = await administrar(actor, async (tx, rolActor) => {
        if (req.rol !== undefined) assertPuedeAsignarRol(rolActor, req.rol);
        const objetivo = await leerObjetivo(tx, rolActor, id);

        const role = req.rol ?? objetivo.role;
        const email = req.email?.toLowerCase().trim() ?? objetivo.email;
        const inmobiliariaId = resolverInmobiliaria(role, req.inmobiliariaId, objetivo.inmobiliariaId);

        if (email !== objetivo.email) await assertEmailDisponible(tx, email);
        // Solo al vincular: conservar la asociación con una inmobiliaria dada de baja es válido.
        if (inmobiliariaId !== null && inmobiliariaId !== objetivo.inmobiliariaId) await assertInmobiliariaVinculable(tx, inmobiliariaId);
        await assertQuedaAdministradorOperativo(tx, objetivo, { role });

        const actualizado = await tx.user.update({
            where: { id },
            data: {
                role,
                email,
                inmobiliariaId,
                ...(req.username !== undefined && { username: req.username.trim() }),
            },
            select: USUARIO_PUBLICO,
        });

        const cambios: AccionAuditoriaUsuario[] = [];
        const registrarCambio = async (accion: AccionAuditoriaUsuario, anterior: string | number | null, nuevo: string | number | null) => {
            if (anterior === nuevo) return;
            await registrarEvento(tx, actor, id, accion, { anterior, nuevo });
            cambios.push(accion);
        };
        await registrarCambio('CAMBIO_ROL', objetivo.role, role);
        await registrarCambio('CAMBIO_EMAIL', objetivo.email, email);
        await registrarCambio('CAMBIO_INMOBILIARIA', objetivo.inmobiliariaId, inmobiliariaId);
        if (cambios.length > 0) await cerrarAccesos(tx, actor, id, cambios);
        return actualizado;
    });
    return { user, message: 'El usuario se actualizo con exito' };
}

async function cambiarEstado(
    tx: Prisma.TransactionClient,
    actor: UsuarioActor,
    objetivo: UsuarioADecidir,
    estado: EstadoUsuario,
    accion: AccionAuditoriaUsuario,
): Promise<UserData> {
    const user = await tx.user.update({ where: { id: objetivo.id }, data: { estado }, select: USUARIO_PUBLICO });
    await registrarEvento(tx, actor, objetivo.id, accion, { anterior: objetivo.estado, nuevo: estado });
    return user;
}

/**
 * Desactivar: la cuenta deja de entrar, sus sesiones y enlaces dejan de valer y conserva identidad,
 * relaciones e historial.
 */
export async function desactivarUsuario(id: number, actor: UsuarioActor): Promise<PutUsuarioResponse> {
    const user = await administrar(actor, async (tx, rolActor) => {
        await bloquearCuentaParaCambio(tx, await leerObjetivo(tx, rolActor, id));
        // Se relee: pudo terminar de activarse mientras se esperaba.
        const objetivo = await leerObjetivo(tx, rolActor, id);
        if (objetivo.estado === 'INACTIVO') throw errorHttp(409, 'El usuario ya está inactivo');
        await assertQuedaAdministradorOperativo(tx, objetivo, { estado: 'INACTIVO' });
        const desactivado = await cambiarEstado(tx, actor, objetivo, 'INACTIVO', 'DESACTIVACION');
        await cerrarAccesos(tx, actor, id, ['DESACTIVACION']);
        return desactivado;
    });
    return { user, message: 'Usuario desactivado con éxito' };
}

/**
 * Reactivar: vuelve a ACTIVO si alguna vez completó la activación; si no, a PENDIENTE_ACTIVACION. No
 * recupera sesiones ni enlaces anteriores.
 */
export async function reactivarUsuario(id: number, actor: UsuarioActor): Promise<PutUsuarioResponse> {
    const user = await administrar(actor, async (tx, rolActor) => {
        const objetivo = await leerObjetivo(tx, rolActor, id);
        if (objetivo.estado !== 'INACTIVO') throw errorHttp(409, 'El usuario no está inactivo');
        return cambiarEstado(tx, actor, objetivo, objetivo.activadoAt === null ? 'PENDIENTE_ACTIVACION' : 'ACTIVO', 'REACTIVACION');
    });
    return { user, message: 'Usuario reactivado con éxito' };
}

// ==============================
// Enlaces de acceso
// ==============================

/**
 * Emite un enlace de activación o de recuperación para que el titular fije su contraseña. El anterior del
 * mismo tipo deja de servir. Emitir no cierra sesiones ni cambia la contraseña vigente.
 */
export function emitirEnlace(id: number, tipo: TipoEnlaceAcceso, actor: UsuarioActor): Promise<EnlaceEmitido> {
    return administrar(actor, async (tx, rolActor) => crearEnlace(tx, actor, await leerObjetivo(tx, rolActor, id), tipo));
}

/** Anula los enlaces vigentes sin emitir otro: por ejemplo, si se entregó a la persona equivocada. */
export function revocarEnlaces(id: number, actor: UsuarioActor): Promise<number> {
    return administrar(actor, async (tx, rolActor) => {
        const objetivo = await leerObjetivo(tx, rolActor, id);
        return revocarEnlacesDeUsuario(tx, actor, objetivo.id, ['SOLICITUD']);
    });
}
