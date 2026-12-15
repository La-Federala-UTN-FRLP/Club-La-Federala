import prisma from '../config/prisma';
import bcrypt from 'bcrypt';
import jwt, { Secret, SignOptions } from 'jsonwebtoken';
import { LoginRequest, LoginResponse } from '../types/auth.types';
import { Role } from '../generated/prisma';
import { getWebEnv } from '../config/env';
import { esIdentidadOperativa } from './authIdentity.service';

type JWTPayload = { 
    sub: number;
    email: string; 
    role: Role;
    inmobiliariaId?: number;
};

// Hash bcrypt constante (cost 10, el mismo de usuario.service y los seeds) de un valor aleatorio
// descartado: no corresponde a ningún usuario ni password. Con email inexistente el login compara
// contra este hash, así ambos caminos de "credenciales inválidas" hacen el mismo trabajo bcrypt.
export const DUMMY_PASSWORD_HASH = '$2b$10$lMbtwk.xhSuMObcuJmsfSOnyZVff73YLQy2uN78UR09Crby/kqbBm';

export async function login(data: LoginRequest): Promise<LoginResponse> {
  // 1. Buscar usuario con su inmobiliaria incluida (los emails se guardan normalizados)
  const user = await prisma.user.findUnique({
    where: { email: data.email.trim().toLowerCase() },
    select: {
      id: true, username: true, email: true, role: true, createdAt: true,
      password: true, estado: true,
      inmobiliaria: { select: { id: true, nombre: true, estadoOperativo: true } },
    },
  });

  // 2. Verificar password (siempre una comparación bcrypt, exista o no el usuario, y también si la
  // cuenta está pendiente de activación y todavía no tiene contraseña)
  const validPassword = await bcrypt.compare(data.password, user?.password ?? DUMMY_PASSWORD_HASH);
  // Una cuenta que no puede operar (pendiente, inactiva, o de una inmobiliaria dada de baja) no entra.
  // Se chequea después de bcrypt y con la misma respuesta que unas credenciales inválidas: no revela
  // que la cuenta existe ni su estado.
  if (!user || !validPassword || !esIdentidadOperativa(user)) {
    const error = new Error('Credenciales inválidas') as any;
    error.statusCode = 401;
    throw error;
  }

  // 3. Generar JWT
  const { jwtSecret, jwtExpiresIn } = getWebEnv();
  const JWT_SECRET = jwtSecret as Secret;
  if (!JWT_SECRET) {
    throw new Error('Falta JWT_SECRET en .env');
  }
  const EXPIRES_IN = jwtExpiresIn;

  // Obtener inmobiliariaId desde la relación incluida
  const inmobiliariaId = user.inmobiliaria?.id ?? null;

  // Incluir inmobiliariaId en el JWT si el rol es INMOBILIARIA.
  // Los claims son informativos: authenticate relee rol y tenant vigentes desde la DB.
  const payload: JWTPayload = {
    sub: user.id,
    email: user.email,
    role: user.role as Role,
    ...(inmobiliariaId != null && { inmobiliariaId }),
  };

  const token = jwt.sign(payload, JWT_SECRET, { algorithm: 'HS256', expiresIn: EXPIRES_IN } as SignOptions);
  
  // 4. Retornar solo los campos del contrato (nunca la password)
  return {
    user: {
      id: user.id,
      username: user.username,
      email: user.email,
      role: user.role,
      createdAt: user.createdAt,
      inmobiliariaId,
      inmobiliariaNombre: user.inmobiliaria?.nombre ?? null,
    },
    token,
  };
}
