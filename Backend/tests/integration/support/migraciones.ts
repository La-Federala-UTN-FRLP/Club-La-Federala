// Pruebas de una migración sobre datos del modelo anterior. Trabaja en bases propias, creadas en el mismo
// servidor descartable y borradas al terminar; la base de TEST_DATABASE_URL no se toca. Prisma CLI corre
// sobre una copia del schema y de las migraciones elegidas, en un directorio temporal.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PrismaClient } from '../../../src/generated/prisma';
import { prisma } from './db';
import { assertDisposableTestDatabaseUrl, testDatabaseName } from './testDatabaseUrl';

const BACKEND = path.resolve(__dirname, '../../..');
const MIGRACIONES = path.join(BACKEND, 'prisma/migrations');
const PRISMA_CLI = require.resolve('prisma/build/index.js', { paths: [BACKEND] });
const ESQUEMA = ['--schema', 'prisma/schema.prisma'];

/** `prefijo` distingue las bases de cada suite: `<base>_<prefijo>_<nombre>`. */
export function entornoDeMigraciones(prefijo: string) {
    const base = testDatabaseName(process.env.TEST_DATABASE_URL);
    const bases = new Set<string>();
    let trabajo = '';

    const urlDe = (db: string) => {
        const url = new URL(process.env.TEST_DATABASE_URL!);
        url.pathname = `/${db}`;
        return assertDisposableTestDatabaseUrl(url.toString());
    };

    function cli(db: string, ...args: string[]) {
        const url = urlDe(db);
        const r = spawnSync(process.execPath, [PRISMA_CLI, ...args], {
            cwd: trabajo, encoding: 'utf-8', env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url, CHECKPOINT_DISABLE: '1' },
        });
        return { codigo: r.status, salida: `${r.stdout}${r.stderr}` };
    }

    return {
        ESQUEMA,
        /** Nombre de una base de esta suite; se borra en `limpiar`. */
        nombre(sufijo: string) {
            const db = `${base}_${prefijo}_${sufijo}`;
            bases.add(db);
            return db;
        },
        urlDe,
        cli,
        aplicar: (db: string) => cli(db, 'migrate', 'deploy', ...ESQUEMA),
        /** Diferencias entre la base y el schema: código 0 si no hay. */
        diferencias: (db: string) => cli(db, 'migrate', 'diff', '--from-url', urlDe(db), '--to-schema-datamodel', 'prisma/schema.prisma', '--exit-code'),

        async preparar() {
            trabajo = mkdtempSync(path.join(tmpdir(), `${prefijo}-migracion-`));
            mkdirSync(path.join(trabajo, 'prisma'));
            cpSync(path.join(BACKEND, 'prisma/schema.prisma'), path.join(trabajo, 'prisma/schema.prisma'));
            await this.borrarBases();
        },
        /** Deja en el directorio de trabajo las migraciones que cumplen el filtro. */
        prepararMigraciones(incluir: (nombre: string) => boolean) {
            const destino = path.join(trabajo, 'prisma/migrations');
            rmSync(destino, { recursive: true, force: true });
            mkdirSync(destino, { recursive: true });
            for (const nombre of readdirSync(MIGRACIONES).filter(incluir)) {
                cpSync(path.join(MIGRACIONES, nombre), path.join(destino, nombre), { recursive: true });
            }
        },
        /** Las migraciones anteriores a `migracion`, para crear la base con el modelo previo. */
        hasta: (migracion: string) => (nombre: string) => nombre < migracion || nombre === 'migration_lock.toml',
        async conBase<T>(db: string, fn: (c: PrismaClient) => Promise<T>): Promise<T> {
            const c = new PrismaClient({ datasources: { db: { url: urlDe(db) } }, log: [] });
            try {
                return await fn(c);
            } finally {
                await c.$disconnect();
            }
        },
        async borrarBases() {
            for (const db of bases) await prisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`);
        },
        async limpiar() {
            await this.borrarBases();
            if (trabajo) rmSync(trabajo, { recursive: true, force: true });
        },
    };
}

/** Ejecuta un script de varias sentencias, una por una (Prisma no admite varias en una llamada). */
export async function cargar(c: PrismaClient, sql: string) {
    for (const sentencia of sql.split(';').map((s) => s.trim()).filter(Boolean)) await c.$executeRawUnsafe(sentencia);
}
