import prisma from '../config/prisma';
import type { Prisma } from '../generated/prisma';
import type { AuthUser, LoginRequest } from '../types/auth.types';
import { writeLog } from '../utils/structuredLog';
import { esIdentidadOperativa } from './authIdentity.service';
import { verificarPassword } from './password.service';
import { crearSesion, revocarSesion } from './sesion.service';
import { bloquearCuentaParaSesion } from './usuarioLock';

const SELECT_CUENTA = {
  id: true, username: true, email: true, role: true, createdAt: true,
  password: true, estado: true,
  inmobiliaria: { select: { id: true, nombre: true, estadoOperativo: true } },
} satisfies Prisma.UserSelect;
type Cuenta = Prisma.UserGetPayload<{ select: typeof SELECT_CUENTA }>;

// Campo por campo: ni la contraseña ni un dato nuevo del modelo llegan a la respuesta por omisión.
const aUsuarioPublico = (user: Cuenta): AuthUser => ({
  id: user.id,
  username: user.username,
  email: user.email,
  role: user.role,
  createdAt: user.createdAt,
  inmobiliariaId: user.inmobiliaria?.id ?? null,
  inmobiliariaNombre: user.inmobiliaria?.nombre ?? null,
});

/** Si la cuenta sigue siendo la que se verificó: mismas credenciales, rol e inmobiliaria. */
const sinCambios = (a: Cuenta, b: Cuenta) =>
  a.password === b.password && a.email === b.email && a.role === b.role && a.inmobiliaria?.id === b.inmobiliaria?.id;

export type OpcionesLogin = {
  /** Credencial que el navegador ya tenía: se cierra al crear la nueva, que la reemplaza en la cookie. */
  credencialAnterior?: string | null;
  /** Etiqueta orientativa del dispositivo (utils/dispositivo.ts), para la lista de sesiones del titular. */
  dispositivo?: string | null;
  /** requestId y traza, para cruzar el evento con el log HTTP. */
  camposLog?: Record<string, unknown>;
};

/**
 * Verifica credenciales y crea una sesión. `credencial` es el valor de la cookie.
 *
 * Argon2id corre sin transacción ni locks. Como mientras tanto la cuenta pudo cambiar, antes de crear la
 * sesión se bloquea y se vuelve a leer: si cambió algo de lo verificado, el login se rechaza.
 */
export async function login(data: LoginRequest, opciones: OpcionesLogin = {}): Promise<{ user: AuthUser; credencial: string }> {
  const leida = await prisma.user.findUnique({
    where: { email: data.email.trim().toLowerCase() },
    select: SELECT_CUENTA,
  });

  // Todos los rechazos hacen la misma verificación y responden igual: no revelan si la cuenta existe ni
  // en qué estado está. El motivo queda solo en el log, sin el email que se escribió.
  const rechazar = (motivo: string): never => {
    writeLog({ severity: 'WARNING', message: 'Inicio de sesión rechazado', motivo, userId: leida?.id ?? null, ...opciones.camposLog });
    throw Object.assign(new Error('Credenciales inválidas'), { statusCode: 401 });
  };

  const passwordValida = await verificarPassword(data.password, leida?.password);
  if (!leida || !passwordValida) return rechazar('credenciales');
  if (!esIdentidadOperativa(leida)) return rechazar('cuenta no operativa');

  const credencial = await prisma.$transaction(async (tx) => {
    await bloquearCuentaParaSesion(tx, { id: leida.id, inmobiliariaId: leida.inmobiliaria?.id ?? null });
    const vigente = await tx.user.findUnique({ where: { id: leida.id }, select: SELECT_CUENTA });
    if (!vigente || !sinCambios(leida, vigente) || !esIdentidadOperativa(vigente)) return null;

    const nueva = await crearSesion(tx, leida.id, { dispositivo: opciones.dispositivo });
    if (opciones.credencialAnterior) await revocarSesion(opciones.credencialAnterior, tx);
    return nueva;
  });
  if (credencial === null) return rechazar('la cuenta cambió durante el inicio de sesión');

  writeLog({ severity: 'INFO', message: 'Inicio de sesión', userId: leida.id, ...opciones.camposLog });
  return { user: aUsuarioPublico(leida), credencial };
}

/** Identidad pública de una cuenta ya autenticada; null si dejó de existir. */
export async function obtenerUsuarioAutenticado(id: number): Promise<AuthUser | null> {
  const user = await prisma.user.findUnique({ where: { id }, select: SELECT_CUENTA });
  return user && aUsuarioPublico(user);
}
