import { Role } from "../generated/prisma";

export interface LoginRequest {
    email: string;
    password: string;
}

/** Identidad pública: lo que devuelven POST /auth/login y GET /auth/me. */
export interface AuthUser {
    id: number;
    email: string;
    username: string;
    role: Role;
    createdAt: Date;
    inmobiliariaId: number | null;
    inmobiliariaNombre: string | null;
}
