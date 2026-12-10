// Aplica las migraciones versionadas (`prisma migrate deploy`) a la base de los tests de integración.
//
//   npm run test:integration:migrate      (con TEST_DATABASE_URL definida; igual en bash y PowerShell)
//
// Antes de invocar a Prisma, y por lo tanto antes de cualquier cambio de esquema:
// 1. valida TEST_DATABASE_URL con el mismo contrato que tests/integration/setup.ts (sin conectarse);
// 2. se conecta con esa URL y verifica el destino efectivo: la base es la de la URL y el servidor no
//    muestra roles ni parámetros de un servicio administrado (assertLocalDisposableServer). Es una
//    heurística sobre señales conocidas, no una prueba de identidad del servidor.
// Prisma recibe esa misma URL como DATABASE_URL y DIRECT_URL (migrate deploy usa DIRECT_URL): las
// variables del entorno tienen prioridad sobre cualquier .env, así que no hay otra ruta de conexión.
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { PrismaClient } from '../../src/generated/prisma';
import { assertLocalDisposableServer, LocalDatabaseGuardError } from '../guards/localDatabase';
import { assertDisposableTestDatabaseUrl, testDatabaseName, TestDatabaseUrlError } from '../../tests/integration/support/testDatabaseUrl';

const BACKEND_DIR = path.resolve(__dirname, '../..');

function abort(message: string): never {
    console.error(`\n⛔ test:integration:migrate abortado: ${message}\n`);
    process.exit(1);
}

async function verifyTarget(url: string): Promise<void> {
    const prisma = new PrismaClient({ datasources: { db: { url } } });
    try {
        await assertLocalDisposableServer((sql) => prisma.$queryRawUnsafe(sql), testDatabaseName(url));
    } finally {
        await prisma.$disconnect();
    }
}

async function main(): Promise<void> {
    let url: string;
    try {
        url = assertDisposableTestDatabaseUrl(process.env.TEST_DATABASE_URL);
        await verifyTarget(url);
    } catch (error) {
        if (error instanceof TestDatabaseUrlError || error instanceof LocalDatabaseGuardError) abort(error.message);
        throw error;
    }

    const prismaCli = require.resolve('prisma/build/index.js', { paths: [BACKEND_DIR] });
    const result = spawnSync(process.execPath, [prismaCli, 'migrate', 'deploy'], {
        cwd: BACKEND_DIR,
        stdio: 'inherit',
        env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url, CHECKPOINT_DISABLE: '1' },
    });
    process.exit(result.status ?? 1);
}

main().catch((error) => abort(error instanceof Error ? error.message.split('\n')[0] : 'error inesperado'));
