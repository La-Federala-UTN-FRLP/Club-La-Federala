// Guardas fail-closed para las herramientas que ESCRIBEN en una base PostgreSQL local y descartable:
// los seeds de desarrollo/QA (prisma/seeds, scripts/qa) y los tests de integración (tests/integration).
// No las usa la app ni el seed de staging (src/scripts/staging-seed tiene sus propias guardas).
//
// Dos capas, ninguna desactivable por variable de entorno:
// 1. URL, antes de crear el cliente Prisma y sin conectarse: PostgreSQL en loopback, sin parámetros
//    que cambien el destino real (`?host=/cloudsql/...` conecta por socket a otra instancia aunque el
//    host diga localhost) y con un nombre de base marcado como descartable.
// 2. Conexión, antes de la primera escritura: la base efectiva es la autorizada y el servidor no es
//    un servicio administrado. Un proxy local (Cloud SQL Auth Proxy, túnel SSH) hace que staging o
//    producción respondan en 127.0.0.1: la URL sola no alcanza para descartarlo.
// NODE_ENV no autoriza nada: solo se rechaza `production` como defensa adicional.

type Env = Record<string, string | undefined>;

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const ALLOWED_PARAMS = new Set(['schema']);

/** Bases de los tests de integración: se vacían en cada test. */
export const TEST_DATABASE_NAME = { pattern: /(^|[_-])(test|ci)($|[_-])/i, label: 'de prueba', words: '"test" o "ci"' };
/** Bases que pueden recibir seeds de desarrollo o QA (incluye las de prueba). */
export const DEV_DATABASE_NAME = { pattern: /(^|[_-])(dev|qa|local|test|ci)($|[_-])/i, label: 'de desarrollo', words: '"dev", "qa", "local", "test" o "ci"' };
export type DatabaseNameRule = typeof TEST_DATABASE_NAME;

// Roles y parámetros que existen solo en servicios administrados (Cloud SQL, AlloyDB, RDS, Azure,
// Supabase, Neon). Un contenedor postgres local no tiene ninguno.
const MANAGED_ROLES = ['cloudsqlsuperuser', 'alloydbsuperuser', 'rds_superuser', 'rdsadmin', 'azure_pg_admin', 'supabase_admin', 'neon_superuser'];
const MANAGED_SETTING_PREFIXES = ['cloudsql.', 'alloydb.', 'rds.', 'azure.'];

export class LocalDatabaseGuardError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'LocalDatabaseGuardError';
    }
}

export type LocalUrlCheck =
    | { ok: true; database: string; host: string; port: string }
    | { ok: false; reason: string };

/**
 * Capa 1. Valida sin conectarse. El motivo del rechazo nunca incluye la URL (puede tener credenciales).
 */
export function checkLocalPostgresUrl(raw: string | undefined, name: DatabaseNameRule): LocalUrlCheck {
    if (raw === undefined || raw.trim() === '') return { ok: false, reason: 'falta la variable' };
    let url: URL;
    try {
        url = new URL(raw);
    } catch {
        return { ok: false, reason: 'no es una URL válida' };
    }
    if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
        return { ok: false, reason: `protocolo ${url.protocol} no soportado` };
    }
    const host = url.hostname.toLowerCase();
    if (!LOOPBACK_HOSTS.has(host)) {
        // Sin el hostname: el de un servicio administrado identifica el proyecto.
        return { ok: false, reason: 'el host no es local (se acepta localhost, 127.0.0.1 o [::1])' };
    }
    const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
    if (!name.pattern.test(database)) {
        return { ok: false, reason: `el nombre de base "${database || '(vacío)'}" no está marcado como ${name.label} (debe contener ${name.words} como palabra)` };
    }
    for (const key of url.searchParams.keys()) {
        if (!ALLOWED_PARAMS.has(key)) return { ok: false, reason: `parámetro "${key}" no permitido (solo schema)` };
    }
    return { ok: true, database, host, port: url.port || '5432' };
}

/** Ejecuta una consulta de solo lectura; con Prisma: `(sql) => prisma.$queryRawUnsafe(sql)`. */
export type ReadQuery = (sql: string) => Promise<unknown>;

/**
 * Capa 2. Verifica la conexión efectiva: `current_database()` debe ser la base autorizada y el
 * servidor no debe ser administrado. Solo lee catálogos del sistema.
 */
export async function assertLocalDisposableServer(query: ReadQuery, expectedDatabase: string): Promise<void> {
    const roles = MANAGED_ROLES.map((r) => `'${r}'`).join(', ');
    const settings = MANAGED_SETTING_PREFIXES.map((p) => `name LIKE '${p}%'`).join(' OR ');
    const rows = (await query(
        `SELECT current_database() AS db,
                (SELECT count(*)::int FROM pg_roles WHERE rolname IN (${roles})) AS managed_roles,
                (SELECT count(*)::int FROM pg_settings WHERE ${settings}) AS managed_settings`,
    )) as Array<{ db: string; managed_roles: number; managed_settings: number }>;
    const row = rows[0];
    if (!row || row.db !== expectedDatabase) {
        throw new LocalDatabaseGuardError(`la base conectada ("${row?.db ?? '(desconocida)'}") no es la autorizada ("${expectedDatabase}")`);
    }
    if (Number(row.managed_roles) > 0 || Number(row.managed_settings) > 0) {
        throw new LocalDatabaseGuardError('el servidor conectado es un servicio administrado (Cloud SQL, RDS, Supabase u otro), no un PostgreSQL local descartable');
    }
}

/** Rechaza ejecutar herramientas de desarrollo dentro de un runtime desplegado. */
export function assertNotDeployedRuntime(env: Env): void {
    if (env.NODE_ENV === 'production') throw new LocalDatabaseGuardError('NODE_ENV=production');
    if (env.K_SERVICE || env.CLOUD_RUN_JOB) throw new LocalDatabaseGuardError('se está ejecutando en Cloud Run');
}

export type DevSeedTarget = { url: string; database: string };

/**
 * Destino de un seed de desarrollo/QA (capa 1 + autorización explícita). Exige que `expectedDbVar`
 * (SEED_EXPECT_DB o QA_DB_NAME) nombre exactamente la base de DATABASE_URL, y que DIRECT_URL, si
 * existe, apunte al mismo servidor y base: el cliente Prisma usa DATABASE_URL, pero un DIRECT_URL
 * distinto en el mismo entorno indica una configuración mezclada.
 */
export function resolveDevSeedTarget(env: Env, expectedDbVar: string): DevSeedTarget {
    assertNotDeployedRuntime(env);
    const main = checkLocalPostgresUrl(env.DATABASE_URL, DEV_DATABASE_NAME);
    if (!main.ok) throw new LocalDatabaseGuardError(`DATABASE_URL rechazada: ${main.reason}`);
    const expected = env[expectedDbVar];
    if (!expected) {
        throw new LocalDatabaseGuardError(`falta ${expectedDbVar}=<nombre de la base local> (autoriza explícitamente el destino)`);
    }
    if (expected !== main.database) {
        throw new LocalDatabaseGuardError(`DATABASE_URL apunta a la base "${main.database}" y ${expectedDbVar} autoriza "${expected}"`);
    }
    if (env.DIRECT_URL !== undefined) {
        const direct = checkLocalPostgresUrl(env.DIRECT_URL, DEV_DATABASE_NAME);
        if (!direct.ok) throw new LocalDatabaseGuardError(`DIRECT_URL rechazada: ${direct.reason}`);
        if (direct.host !== main.host || direct.port !== main.port || direct.database !== main.database) {
            throw new LocalDatabaseGuardError('DIRECT_URL apunta a otro servidor o base que DATABASE_URL');
        }
    }
    return { url: env.DATABASE_URL as string, database: main.database };
}

/**
 * Para los scripts: crea el cliente Prisma solo con un destino válido (si no, aborta sin conectarse)
 * y devuelve `verifyConnection`, que debe llamarse antes de la primera escritura.
 */
export function openDevSeedClient<C>(
    label: string,
    makeClient: (url: string) => C,
    query: (client: C) => ReadQuery,
    expectedDbVar = 'SEED_EXPECT_DB',
    env: Env = process.env,
): { prisma: C; database: string; verifyConnection: () => Promise<void> } {
    const fail = (error: unknown): never => {
        if (!(error instanceof LocalDatabaseGuardError)) throw error;
        console.error(`\n⛔ ${label} abortado: ${error.message}. Solo corre contra una PostgreSQL local y descartable (ver docs/development/setup-local.md).\n`);
        process.exit(1);
    };
    let target: DevSeedTarget;
    try {
        target = resolveDevSeedTarget(env, expectedDbVar);
    } catch (error) {
        return fail(error);
    }
    const prisma = makeClient(target.url);
    return {
        prisma,
        database: target.database,
        verifyConnection: () => assertLocalDisposableServer(query(prisma), target.database).catch(fail),
    };
}
