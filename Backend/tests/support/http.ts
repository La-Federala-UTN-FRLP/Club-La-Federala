/**
 * Helpers para tests de contrato HTTP (supertest sobre la app real).
 *
 * Los services se mockean en cada suite; acá se resuelve el entorno web mínimo, las cabeceras que envía
 * el navegador y la sesión que valida authenticate.
 *
 * authHeader(...) devuelve la cookie de sesión de un usuario vigente más las cabeceras que exige la
 * protección CSRF. La credencial es sintética: codifica el id del usuario. Cómo se resuelve depende de
 * authIdentity en useTestWebEnv():
 *  - 'registry' (por defecto): un registro en memoria, que authHeader completa. setTestIdentity cambia o
 *    elimina a un usuario, y sessionHeader(id) representa una sesión sin registrar a nadie;
 *  - 'db': la sesión se da por válida, pero la cuenta se lee con la consulta real de User (la suite
 *    mockea Prisma o usa PostgreSQL);
 *  - 'real': nada se reemplaza; la suite crea sus propias sesiones.
 */
import prisma from '../../src/config/prisma';
import { initWebEnv, resetWebEnvForTests } from '../../src/config/env';
import { CSRF_HEADER, CSRF_HEADER_VALUE } from '../../src/middlewares/csrf.middleware';
import { aIdentidad, esIdentidadOperativa, SELECT_IDENTIDAD, type AuthIdentity } from '../../src/services/authIdentity.service';
import * as sesionService from '../../src/services/sesion.service';
import { SESSION_COOKIE } from '../../src/utils/sessionCookie';

const TEST_EMAIL = 'test@example.com';

/** Cabeceras con las que el frontend hace cualquier request que modifica estado. */
export const CSRF = { Origin: 'http://localhost:5173', [CSRF_HEADER]: CSRF_HEADER_VALUE };

/**
 * IDs de path que la política común (positiveIntString) rechaza con 400.
 * Al armar la URL pasarlos por encodeURIComponent: " 12" viaja como %2012.
 */
export const INVALID_PATH_IDS = ['abc', '5abc', '1.5', '-1', '0', '1e2', '10e-1', '0x10', '007', '+5', ' 12', '2147483648'];

type TestWebEnvOptions = {
    authIdentity?: 'registry' | 'db' | 'real';
    /** Explicit startup fixture; process.env changes do not update cached WebEnv. */
    env?: Record<string, string | undefined>;
};

// "DB" de usuarios de test (por archivo de test: Jest aísla los módulos de cada suite).
const identities = new Map<number, AuthIdentity>();
// Id estable por (rol, tenant) cuando el test no fija uno: cada combinación es un usuario distinto.
const subPorUsuario = new Map<string, number>();

// Mismo formato que una credencial real (43 caracteres base64url), con el id al final.
const PREFIJO = 'credencial-de-test-';
const credencialDe = (id: number) => `${PREFIJO}${String(id).padStart(43 - PREFIJO.length, '0')}`;
const idDe = (credencial: string) => (credencial.startsWith(PREFIJO) ? Number(credencial.slice(PREFIJO.length)) : null);

async function identidadEnBase(id: number): Promise<AuthIdentity | null> {
    const user = await prisma.user.findUnique({ where: { id }, select: SELECT_IDENTIDAD });
    return user && esIdentidadOperativa(user) ? aIdentidad(user) : null;
}

/** Registra beforeAll/afterAll que inicializan y limpian el entorno web de test. */
export function useTestWebEnv(options: TestWebEnvOptions = {}): void {
    const modo = options.authIdentity ?? 'registry';

    beforeAll(() => {
        initWebEnv({
            NODE_ENV: 'test',
            DATABASE_URL: 'postgresql://user:pass@localhost:5432/federala',
            SUPABASE_URL: 'https://example.supabase.co',
            SUPABASE_SERVICE_KEY: 'unit-test-service-key',
            ...options.env,
        });
    });

    if (modo !== 'real') {
        // En beforeEach: sobrevive a restoreAllMocks/resetAllMocks que hagan las suites.
        beforeEach(() => {
            jest.spyOn(sesionService, 'validarSesion').mockImplementation(async (credencial) => {
                const id = idDe(credencial);
                if (id === null) return null;
                return modo === 'db' ? identidadEnBase(id) : identities.get(id) ?? null;
            });
        });
    }

    afterAll(() => {
        resetWebEnvForTests();
    });
}

/** Cabeceras de un navegador con esa credencial en la cookie. */
export function cookieHeader(credencial: string): Record<string, string> {
    return { Cookie: `${SESSION_COOKIE}=${credencial}`, ...CSRF };
}

/** Sesión de ese usuario, sin registrarlo en la "DB" de test. */
export function sessionHeader(id: number): Record<string, string> {
    return cookieHeader(credencialDe(id));
}

/** Cambia (o con null elimina) el usuario vigente de un id en la "DB" de test. */
export function setTestIdentity(sub: number, identity: Omit<AuthIdentity, 'id'> | null): void {
    if (identity == null) identities.delete(sub);
    else identities.set(sub, { id: sub, ...identity });
}

/**
 * Sesión de un usuario vigente con ese rol/tenant: lo registra en la "DB" de test. Sin sub explícito,
 * cada combinación rol+tenant recibe un id propio y estable.
 */
export function authHeader(role: string, inmobiliariaId?: number, sub?: number): Record<string, string> {
    const clave = `${role}|${inmobiliariaId ?? ''}`;
    let id = sub ?? subPorUsuario.get(clave);
    if (id == null) {
        id = 1000 + subPorUsuario.size;
        subPorUsuario.set(clave, id);
    }
    setTestIdentity(id, { email: TEST_EMAIL, role: role as AuthIdentity['role'], inmobiliariaId: inmobiliariaId ?? null });
    return sessionHeader(id);
}
