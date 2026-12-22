// Guardas de destino de la inicialización del primer administrador. Se evalúan antes de leer o escribir y
// fallan cerradas: ante la duda, no se ejecuta.
//
// - local:      PostgreSQL en loopback, fuera de Cloud Run, con una base marcada como descartable (dev, qa,
//               local, test o ci) y que no sea un servicio administrado detrás de un proxy local.
// - produccion: solo como ejecución del Job federala-prod-admin-bootstrap del proyecto cclf-produccion
//               (verificado contra el metadata server de GCP), con una base remota.
// En los dos casos --expect-db tiene que nombrar la base conectada (current_database()).
//
// Staging no está habilitado: ya tiene administradores operativos y su seed tiene sus propias guardas.
// Las reglas de "local" repiten las de scripts/guards/localDatabase.ts, que está fuera de src y no entra en
// la imagen del Job.

export type Destino = 'local' | 'produccion';

export const PRODUCCION_PROYECTO = 'cclf-produccion';
export const PRODUCCION_JOB = 'federala-prod-admin-bootstrap';

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const BASE_LOCAL = /(^|[_-])(dev|qa|local|test|ci)($|[_-])/i;
const ROLES_ADMINISTRADOS = ['cloudsqlsuperuser', 'alloydbsuperuser', 'rds_superuser', 'rdsadmin', 'azure_pg_admin', 'supabase_admin', 'neon_superuser'];

export class GuardaError extends Error {
    constructor(message: string) {
        super(message);
        this.name = 'GuardaError';
    }
}

type Env = Record<string, string | undefined>;
export type ConexionActual = { base: string; administrado: boolean };

export type DependenciasGuarda = {
    env: Env;
    /** current_database() y si el servidor tiene roles de un servicio administrado. */
    conexion: () => Promise<ConexionActual>;
    /** Proyecto de GCP según el metadata server, o null fuera de GCP. */
    proyecto: () => Promise<string | null>;
};

export async function proyectoDesdeMetadata(): Promise<string | null> {
    try {
        const res = await fetch('http://metadata.google.internal/computeMetadata/v1/project/project-id', {
            headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(3000),
        });
        return res.ok ? (await res.text()).trim() : null;
    } catch {
        return null;
    }
}

/** Consulta de la conexión efectiva; con Prisma: `(sql) => prisma.$queryRawUnsafe(sql)`. Solo lee catálogos. */
export async function leerConexion(query: (sql: string) => Promise<unknown>): Promise<ConexionActual> {
    const roles = ROLES_ADMINISTRADOS.map((r) => `'${r}'`).join(', ');
    const [fila] = (await query(
        `SELECT current_database() AS base, (SELECT count(*)::int FROM pg_roles WHERE rolname IN (${roles})) AS administrados`,
    )) as Array<{ base: string; administrados: number }>;
    return { base: fila.base, administrado: Number(fila.administrados) > 0 };
}

function hostDeLaBase(url: string | undefined): { host: string; params: string[] } | null {
    if (!url) return null;
    try {
        const u = new URL(url);
        if (u.protocol !== 'postgresql:' && u.protocol !== 'postgres:') return null;
        // Socket de Cloud SQL (?host=/cloudsql/...) o host de red.
        return { host: (u.searchParams.get('host') ?? u.hostname).toLowerCase(), params: [...u.searchParams.keys()] };
    } catch {
        return null;
    }
}

/** Devuelve el destino autorizado o lanza GuardaError. Los mensajes no incluyen la URL de la base. */
export async function assertDestino(destino: string | undefined, baseEsperada: string | undefined, deps: DependenciasGuarda): Promise<Destino> {
    if (destino !== 'local' && destino !== 'produccion') throw new GuardaError('Falta --target=local|produccion');
    if (!baseEsperada) throw new GuardaError('Falta --expect-db=<nombre de la base conectada>');
    const url = hostDeLaBase(deps.env.DATABASE_URL);
    if (!url) throw new GuardaError('DATABASE_URL ausente o inválida');
    const enCloudRun = Boolean(deps.env.CLOUD_RUN_JOB || deps.env.K_SERVICE);

    if (destino === 'local') {
        if (!LOOPBACK.has(url.host)) throw new GuardaError('target=local exige una base en localhost');
        if (url.params.some((p) => p !== 'schema')) throw new GuardaError('target=local no admite parámetros de conexión que cambien el destino (solo schema)');
        if (enCloudRun) throw new GuardaError('target=local no se ejecuta en Cloud Run');
        if (!BASE_LOCAL.test(baseEsperada)) throw new GuardaError('target=local exige una base marcada como descartable (dev, qa, local, test o ci)');
    } else {
        if (LOOPBACK.has(url.host)) throw new GuardaError('target=produccion no admite una base en localhost');
        if (deps.env.CLOUD_RUN_JOB !== PRODUCCION_JOB) throw new GuardaError(`target=produccion solo corre como ejecución del Job ${PRODUCCION_JOB}`);
        if ((await deps.proyecto()) !== PRODUCCION_PROYECTO) throw new GuardaError('El proyecto de GCP no es el de producción: se rechaza');
    }

    const conexion = await deps.conexion();
    if (conexion.base !== baseEsperada) throw new GuardaError('La base conectada no coincide con --expect-db');
    if (destino === 'local' && conexion.administrado) {
        throw new GuardaError('target=local está conectado a un servicio administrado (Cloud SQL u otro), no a un PostgreSQL local');
    }
    return destino;
}
