// Base de integración (#391): comprueba que la PostgreSQL descartable es la esperada antes de que
// las suites de dominio dependan de ella. Si falla esta suite, las demás no son confiables.
import { readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { assertLocalDisposableServer, resolveDevSeedTarget } from '../../scripts/guards/localDatabase';
import { crearPersona, prisma, resetDb, verificarBaseDescartable } from './support/db';
import { testDatabaseName } from './support/testDatabaseUrl';

const MIGRATIONS_DIR = path.resolve(__dirname, '../../prisma/migrations');
const nombreBase = testDatabaseName(process.env.TEST_DATABASE_URL);
const consulta = (sql: string) => prisma.$queryRawUnsafe(sql);

afterAll(async () => {
    await prisma.$disconnect();
});

describe('PostgreSQL de integración', () => {
    test('es PostgreSQL 17, la versión de Cloud SQL', async () => {
        const [{ version }] = await prisma.$queryRaw<Array<{ version: number }>>`SELECT current_setting('server_version_num')::int AS version`;
        expect(Math.floor(version / 10000)).toBe(17);
    });

    test('la conexión efectiva es la base de TEST_DATABASE_URL y no un servicio administrado', async () => {
        await expect(verificarBaseDescartable()).resolves.toBeUndefined();
        await expect(assertLocalDisposableServer(consulta, 'federala')).rejects.toThrow(/no es la autorizada/);
    });

    test('tiene aplicadas todas las migraciones del repositorio, sin fallidas', async () => {
        const enRepo = readdirSync(MIGRATIONS_DIR).filter((d) => statSync(path.join(MIGRATIONS_DIR, d)).isDirectory()).sort();
        const aplicadas = await prisma.$queryRaw<Array<{ migration_name: string }>>`
            SELECT migration_name FROM "_prisma_migrations"
            WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`;
        const [{ fallidas }] = await prisma.$queryRaw<Array<{ fallidas: number }>>`
            SELECT count(*)::int AS fallidas FROM "_prisma_migrations" WHERE finished_at IS NULL AND rolled_back_at IS NULL`;
        expect(aplicadas.map((m) => m.migration_name)).toEqual(enRepo);
        expect(fallidas).toBe(0);
    });

    test('resetDb vacía las tablas de la app y conserva el historial de migraciones', async () => {
        await crearPersona();
        expect(await prisma.persona.count()).toBeGreaterThan(0);
        await resetDb();
        expect(await prisma.persona.count()).toBe(0);
        const [{ migraciones }] = await prisma.$queryRaw<Array<{ migraciones: number }>>`SELECT count(*)::int AS migraciones FROM "_prisma_migrations"`;
        expect(migraciones).toBeGreaterThan(0);
    });

    test('las guardas de los seeds aceptan esta base solo con autorización explícita', async () => {
        const url = process.env.TEST_DATABASE_URL;
        const destino = resolveDevSeedTarget({ DATABASE_URL: url, SEED_EXPECT_DB: nombreBase }, 'SEED_EXPECT_DB');
        await expect(assertLocalDisposableServer(consulta, destino.database)).resolves.toBeUndefined();
        expect(() => resolveDevSeedTarget({ DATABASE_URL: url }, 'SEED_EXPECT_DB')).toThrow(/falta SEED_EXPECT_DB/);
    });
});
