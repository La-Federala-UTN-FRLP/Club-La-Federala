// Guardas de entorno y destino. El seed solo escribe en:
//  - local:   una base PostgreSQL en localhost cuyo nombre coincide con --expect-db;
//  - staging: una ejecución del Job federala-staging-expirations del proyecto la-federala-staging-utn
//             (verificado contra el metadata server de GCP), con --expect-db = current_database().
// Cualquier otro proyecto (por ejemplo, un futuro producción) se rechaza: la allowlist tiene uno solo.

export type Target = 'local' | 'staging';

export const STAGING_PROJECT = 'la-federala-staging-utn';
export const STAGING_JOBS = ['federala-staging-expirations'];
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export class GuardError extends Error {}

type Env = Record<string, string | undefined>;
type DbName = () => Promise<string>;
type ProjectId = () => Promise<string | null>;

export async function metadataProjectId(): Promise<string | null> {
    try {
        const res = await fetch('http://metadata.google.internal/computeMetadata/v1/project/project-id', {
            headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(3000),
        });
        return res.ok ? (await res.text()).trim() : null;
    } catch {
        return null;
    }
}

function databaseHost(url: string | undefined): string | null {
    if (!url) return null;
    try {
        const u = new URL(url);
        if (!u.protocol.startsWith('postgres')) return null;
        // Socket de Cloud SQL (?host=/cloudsql/...) o host de red.
        return u.searchParams.get('host') ?? u.hostname;
    } catch {
        return null;
    }
}

export async function assertTarget(target: string | undefined, expectDb: string | undefined,
    deps: { env: Env; dbName: DbName; projectId: ProjectId }): Promise<Target> {
    if (target !== 'local' && target !== 'staging') throw new GuardError('Falta --target=local|staging');
    if (!expectDb) throw new GuardError('Falta --expect-db=<nombre de la base> (se obtiene con el comando inventory)');
    const host = databaseHost(deps.env.DATABASE_URL);
    if (!host) throw new GuardError('DATABASE_URL ausente o inválida');

    if (target === 'local') {
        if (!LOCAL_HOSTS.has(host)) throw new GuardError('target=local exige una base en localhost');
        if (deps.env.CLOUD_RUN_JOB || deps.env.K_SERVICE) throw new GuardError('target=local no se ejecuta en Cloud Run');
    } else {
        if (LOCAL_HOSTS.has(host)) throw new GuardError('target=staging no admite una base en localhost');
        if (!deps.env.CLOUD_RUN_JOB || !STAGING_JOBS.includes(deps.env.CLOUD_RUN_JOB)) {
            throw new GuardError(`target=staging solo corre como ejecución de ${STAGING_JOBS.join(', ')}`);
        }
        const project = await deps.projectId();
        if (project !== STAGING_PROJECT) throw new GuardError('El proyecto de GCP no es el de staging: se rechaza (protección contra producción)');
    }
    const db = await deps.dbName();
    if (db !== expectDb) throw new GuardError(`La base conectada no coincide con --expect-db`);
    return target;
}
