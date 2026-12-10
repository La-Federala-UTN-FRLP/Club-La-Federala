// Guardas de los seeds de desarrollo/QA y de qa:api (scripts/guards/localDatabase.ts).
// Funciones puras y consultas simuladas: ningún caso se conecta a una base. La verificación contra
// PostgreSQL real está en tests/integration/infra.int.test.ts.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
    assertLocalDisposableServer,
    LocalDatabaseGuardError,
    openDevSeedClient,
    resolveDevSeedTarget,
    type ReadQuery,
} from '../../../scripts/guards/localDatabase';
import { stripComments } from '../../support/sourceGuards';

const BACKEND = path.resolve(__dirname, '../../..');
const LOCAL_QA = 'postgresql://federala_qa:secreto@127.0.0.1:5433/federala_qa?schema=public';
const LOCAL_DEV = 'postgresql://dev:secreto@localhost:5432/federala_dev';

describe('resolveDevSeedTarget: destino explícitamente autorizado', () => {
    test.each([
        ['base QA con QA_DB_NAME', { DATABASE_URL: LOCAL_QA, DIRECT_URL: LOCAL_QA, QA_DB_NAME: 'federala_qa' }, 'QA_DB_NAME', 'federala_qa'],
        ['base de desarrollo con SEED_EXPECT_DB', { DATABASE_URL: LOCAL_DEV, SEED_EXPECT_DB: 'federala_dev' }, 'SEED_EXPECT_DB', 'federala_dev'],
        ['NODE_ENV=development no cambia nada', { DATABASE_URL: LOCAL_DEV, SEED_EXPECT_DB: 'federala_dev', NODE_ENV: 'development' }, 'SEED_EXPECT_DB', 'federala_dev'],
    ])('acepta %s', (_caso, env, variable, database) => {
        expect(resolveDevSeedTarget(env, variable)).toEqual({ url: env.DATABASE_URL, database });
    });

    const expect_ = { SEED_EXPECT_DB: 'federala_dev' };
    test.each<[string, Record<string, string | undefined>, RegExp]>([
        ['sin DATABASE_URL (no cae en Backend/.env por defecto)', { ...expect_ }, /DATABASE_URL rechazada: falta/],
        ['Supabase', { ...expect_, DATABASE_URL: 'postgresql://u:secreto@db.abcd.supabase.co:5432/federala_dev' }, /host/],
        ['Cloud SQL por IP', { ...expect_, DATABASE_URL: 'postgresql://u:secreto@34.95.10.20:5432/federala_dev' }, /host/],
        ['IP privada', { ...expect_, DATABASE_URL: 'postgresql://u:secreto@10.20.0.3:5432/federala_dev' }, /host/],
        ['hostname de compose', { ...expect_, DATABASE_URL: 'postgresql://u:secreto@db:5432/federala_dev' }, /host/],
        ['socket de Cloud SQL por ?host= con localhost', { ...expect_, DATABASE_URL: 'postgresql://u:secreto@localhost/federala_dev?host=/cloudsql/p:r:i' }, /parámetro "host"/],
        ['otro parámetro de conexión', { ...expect_, DATABASE_URL: `${LOCAL_DEV}?sslmode=require` }, /parámetro "sslmode"/],
        ['base local sin marca de desarrollo', { SEED_EXPECT_DB: 'federala', DATABASE_URL: 'postgresql://u:secreto@127.0.0.1:5432/federala' }, /no está marcado como de desarrollo/],
        ['base postgres', { SEED_EXPECT_DB: 'postgres', DATABASE_URL: 'postgresql://u:secreto@127.0.0.1:5432/postgres' }, /no está marcado/],
        ['sin autorización explícita', { DATABASE_URL: LOCAL_DEV }, /falta SEED_EXPECT_DB/],
        ['autorización para otra base', { DATABASE_URL: LOCAL_DEV, SEED_EXPECT_DB: 'federala_qa' }, /autoriza "federala_qa"/],
        ['DIRECT_URL remota', { ...expect_, DATABASE_URL: LOCAL_DEV, DIRECT_URL: 'postgresql://u:secreto@10.20.0.3:5432/federala_dev' }, /DIRECT_URL rechazada/],
        ['DIRECT_URL a otra base local', { ...expect_, DATABASE_URL: LOCAL_DEV, DIRECT_URL: 'postgresql://u:secreto@localhost:5432/federala_qa' }, /DIRECT_URL apunta a otro/],
        ['DIRECT_URL a otro puerto local (otro servidor)', { ...expect_, DATABASE_URL: LOCAL_DEV, DIRECT_URL: 'postgresql://u:secreto@localhost:6543/federala_dev' }, /DIRECT_URL apunta a otro/],
        ['NODE_ENV=production', { ...expect_, DATABASE_URL: LOCAL_DEV, NODE_ENV: 'production' }, /NODE_ENV=production/],
        ['Cloud Run (servicio)', { ...expect_, DATABASE_URL: LOCAL_DEV, K_SERVICE: 'federala-api' }, /Cloud Run/],
        ['Cloud Run (job)', { ...expect_, DATABASE_URL: LOCAL_DEV, CLOUD_RUN_JOB: 'federala-staging-expirations' }, /Cloud Run/],
    ])('rechaza %s', (_caso, env, motivo) => {
        expect(() => resolveDevSeedTarget(env, 'SEED_EXPECT_DB')).toThrow(LocalDatabaseGuardError);
        expect(() => resolveDevSeedTarget(env, 'SEED_EXPECT_DB')).toThrow(motivo);
    });

    test('ninguna variable de confirmación genérica habilita un destino remoto', () => {
        const env = {
            DATABASE_URL: 'postgresql://u:secreto@34.95.10.20:5432/federala_dev',
            SEED_EXPECT_DB: 'federala_dev',
            SEED_RESET: '1', SEED_FORCE: '1', FORCE: 'true', CONFIRM: 'yes', I_KNOW_WHAT_I_AM_DOING: '1', NODE_ENV: 'test',
        };
        expect(() => resolveDevSeedTarget(env, 'SEED_EXPECT_DB')).toThrow(/el host no es local/);
    });

    test('los mensajes no repiten credenciales', () => {
        for (const DATABASE_URL of ['postgresql://u:secreto@10.0.0.1:5432/federala_dev', 'postgresql://u:secreto@127.0.0.1:5432/prod', 'no-url secreto']) {
            expect(() => resolveDevSeedTarget({ DATABASE_URL, SEED_EXPECT_DB: 'x' }, 'SEED_EXPECT_DB')).toThrow(/^(?!.*secreto).*$/s);
        }
        // Tampoco el hostname remoto (identifica el proyecto del proveedor).
        expect(() => resolveDevSeedTarget({ DATABASE_URL: 'postgresql://u:p@db.proyecto123.supabase.co:5432/f_dev', SEED_EXPECT_DB: 'f_dev' }, 'SEED_EXPECT_DB'))
            .toThrow(/^(?!.*proyecto123).*$/s);
    });
});

describe('assertLocalDisposableServer: conexión efectiva', () => {
    const fila = (db: string, managed_roles = 0, managed_settings = 0): ReadQuery => async () => [{ db, managed_roles, managed_settings }];

    test('acepta la base autorizada en un PostgreSQL sin rastros de servicio administrado', async () => {
        await expect(assertLocalDisposableServer(fila('federala_qa'), 'federala_qa')).resolves.toBeUndefined();
    });

    test.each<[string, ReadQuery, RegExp]>([
        ['otra base (por ejemplo, otro proyecto en el mismo puerto)', fila('federala'), /no es la autorizada/],
        ['sin resultado', async () => [], /desconocida/],
        ['roles de Cloud SQL/RDS/Supabase (proxy en localhost)', fila('federala_qa', 1), /servicio administrado/],
        ['parámetros cloudsql.* (proxy en localhost)', fila('federala_qa', 0, 3), /servicio administrado/],
    ])('rechaza %s', async (_caso, query, motivo) => {
        await expect(assertLocalDisposableServer(query, 'federala_qa')).rejects.toThrow(motivo);
    });

    test('solo consulta catálogos (no escribe)', async () => {
        const sqls: string[] = [];
        await assertLocalDisposableServer(async (sql) => { sqls.push(sql); return [{ db: 'f_qa', managed_roles: 0, managed_settings: 0 }]; }, 'f_qa');
        expect(sqls).toHaveLength(1);
        expect(sqls[0]).toMatch(/^\s*SELECT/);
        expect(sqls[0]).not.toMatch(/\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE)\b/i);
        expect(sqls[0]).toMatch(/cloudsqlsuperuser/);
    });
});

describe('openDevSeedClient: aborta antes de crear el cliente o de escribir', () => {
    let exit: jest.SpyInstance;
    let stderr: jest.SpyInstance;
    beforeEach(() => {
        exit = jest.spyOn(process, 'exit').mockImplementation(((code?: number) => { throw new Error(`exit ${code}`); }) as never);
        stderr = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    });
    afterEach(() => {
        exit.mockRestore();
        stderr.mockRestore();
    });

    test('con un destino remoto sale con código 1 sin crear el cliente y sin imprimir la URL', () => {
        const make = jest.fn();
        const env = { DATABASE_URL: 'postgresql://u:secreto@db.abcd.supabase.co:5432/federala_dev', SEED_EXPECT_DB: 'federala_dev' };
        expect(() => openDevSeedClient('seed:test', make, () => async () => [], 'SEED_EXPECT_DB', env)).toThrow('exit 1');
        expect(make).not.toHaveBeenCalled();
        expect(stderr.mock.calls.flat().join(' ')).not.toMatch(/secreto|supabase\.co:5432/);
    });

    test('con un destino válido crea el cliente con la URL validada; verifyConnection aborta ante un servidor administrado', async () => {
        const make = jest.fn((url: string) => ({ url }));
        const env = { DATABASE_URL: LOCAL_DEV, SEED_EXPECT_DB: 'federala_dev' };
        const target = openDevSeedClient('seed:test', make, () => async () => [{ db: 'federala_dev', managed_roles: 1, managed_settings: 0 }], 'SEED_EXPECT_DB', env);
        expect(make).toHaveBeenCalledWith(LOCAL_DEV);
        expect(target.database).toBe('federala_dev');
        await expect(target.verifyConnection()).rejects.toThrow('exit 1');
    });
});

describe('scripts que escriben en bases de desarrollo/QA', () => {
    const pkg = JSON.parse(readFileSync(path.join(BACKEND, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
    // seed:staging* tiene sus propias guardas (src/scripts/staging-seed/guards.ts).
    const scripts = Object.entries(pkg.scripts).filter(([name]) => (name.startsWith('seed:') && !name.startsWith('seed:staging')) || name === 'qa:api');
    const fileOf = (cmd: string) => /\s(\S+\.ts)\b/.exec(cmd)?.[1];

    test('la lista no está vacía y cada entrada apunta a un archivo', () => {
        expect(scripts.map(([n]) => n).sort()).toEqual(['qa:api', 'seed:core', 'seed:lrv', 'seed:personas', 'seed:qa']);
        for (const [, cmd] of scripts) expect(fileOf(cmd)).toBeDefined();
    });

    test.each(scripts)('%s crea Prisma con la guarda y verifica la conexión antes de escribir', (_name, cmd) => {
        const code = stripComments(readFileSync(path.join(BACKEND, fileOf(cmd)!), 'utf8'));
        expect(code).toMatch(/openDevSeedClient\(/);
        expect(code).not.toMatch(/new PrismaClient\(\s*\)/);
        // Primera instrucción de main(): nada se escribe antes de verificar la conexión.
        expect(code).toMatch(/async function main\(\)\s*\{\s*await \w+\.verifyConnection\(\);/);
    });

    test('test:integration:migrate verifica URL y conexión efectiva antes de invocar a Prisma, con esa misma URL', () => {
        expect(pkg.scripts['test:integration:migrate']).toMatch(/scripts\/test-db\/migrate\.ts/);
        const code = stripComments(readFileSync(path.join(BACKEND, 'scripts/test-db/migrate.ts'), 'utf8'));
        const main = code.slice(code.indexOf('async function main()'));
        const validaUrl = main.indexOf('assertDisposableTestDatabaseUrl(process.env.TEST_DATABASE_URL)');
        const verifica = main.indexOf('await verifyTarget(url)');
        const migra = main.indexOf('spawnSync(');
        expect(validaUrl).toBeGreaterThan(-1);
        expect(verifica).toBeGreaterThan(validaUrl);
        expect(migra).toBeGreaterThan(verifica);
        expect(code).toMatch(/assertLocalDisposableServer\(/);
        expect(main).toMatch(/DATABASE_URL: url, DIRECT_URL: url/);
        // Única invocación de Prisma CLI.
        expect(code.match(/spawnSync\(|execSync\(|exec\(/g)).toHaveLength(1);
    });

    test('seed:core no contiene contraseñas fijas', () => {
        const code = readFileSync(path.join(BACKEND, 'prisma/seeds/seed.users_inmobiliarias.ts'), 'utf8');
        expect(code).not.toMatch(/password\s*:\s*["'`]/);
        expect(code).not.toMatch(/hash(?:Password)?\(\s*userData\.password/);
        expect(code).toMatch(/randomBytes\(/);
    });
});
