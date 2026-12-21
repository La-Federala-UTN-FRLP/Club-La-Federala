// Migración 20261215120000_identidad_usuarios (D4.1, AI-070) sobre datos del modelo anterior.
// Trabaja en bases propias, creadas en el mismo servidor descartable y borradas al terminar; la base de
// TEST_DATABASE_URL no se toca.
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PrismaClient } from '../../src/generated/prisma';
import { assertDisposableTestDatabaseUrl, testDatabaseName } from './support/testDatabaseUrl';
import { prisma, verificarBaseDescartable } from './support/db';

const MIGRACION = '20261215120000_identidad_usuarios';
const BACKEND = path.resolve(__dirname, '../..');
const MIGRACIONES = path.join(BACKEND, 'prisma/migrations');
const PRISMA_CLI = require.resolve('prisma/build/index.js', { paths: [BACKEND] });

const base = testDatabaseName(process.env.TEST_DATABASE_URL);
const [PREVIA, COHERENTE, INCOHERENTE] = ['previa', 'coherente', 'incoherente'].map((s) => `${base}_d41_${s}`);

const urlDe = (db: string) => {
    const url = new URL(process.env.TEST_DATABASE_URL!);
    url.pathname = `/${db}`;
    return assertDisposableTestDatabaseUrl(url.toString());
};

let trabajo: string;

function cli(db: string, ...args: string[]) {
    const url = urlDe(db);
    const r = spawnSync(process.execPath, [PRISMA_CLI, ...args], {
        cwd: trabajo, encoding: 'utf-8', env: { ...process.env, DATABASE_URL: url, DIRECT_URL: url, CHECKPOINT_DISABLE: '1' },
    });
    return { codigo: r.status, salida: `${r.stdout}${r.stderr}` };
}
const ESQUEMA = ['--schema', 'prisma/schema.prisma'];
const aplicar = (db: string) => cli(db, 'migrate', 'deploy', ...ESQUEMA);

/** Deja en el directorio de trabajo las migraciones que cumplen el filtro. */
function prepararMigraciones(incluir: (nombre: string) => boolean) {
    const destino = path.join(trabajo, 'prisma/migrations');
    rmSync(destino, { recursive: true, force: true });
    mkdirSync(destino, { recursive: true });
    for (const nombre of readdirSync(MIGRACIONES).filter(incluir)) {
        cpSync(path.join(MIGRACIONES, nombre), path.join(destino, nombre), { recursive: true });
    }
}

async function conBase<T>(db: string, fn: (c: PrismaClient) => Promise<T>): Promise<T> {
    const c = new PrismaClient({ datasources: { db: { url: urlDe(db) } }, log: [] });
    try {
        return await fn(c);
    } finally {
        await c.$disconnect();
    }
}
const borrarBases = async () => {
    for (const db of [COHERENTE, INCOHERENTE, PREVIA]) await prisma.$executeRawUnsafe(`DROP DATABASE IF EXISTS "${db}" WITH (FORCE)`);
};

// Modelo anterior: la asociación está en Inmobiliaria.userId y la contraseña es obligatoria.
const FIXTURES = `
    INSERT INTO "User" ("id", "username", "email", "password", "role", "createdAt") VALUES
        (1, 'admin', 'admin@x.test', 'h1', 'ADMINISTRADOR', '2025-01-01'),
        (2, 'tecnico', 'tecnico@x.test', 'h2', 'TECNICO', '2025-01-02'),
        (11, 'norte', 'norte@x.test', 'h3', 'INMOBILIARIA', '2025-01-03'),
        (12, 'sur', 'sur@x.test', 'h4', 'INMOBILIARIA', '2025-01-04');
    INSERT INTO "Inmobiliaria" ("id", "nombre", "razonSocial", "estadoOperativo", "userId") VALUES
        (101, 'Norte', 'Norte SA', 'OPERATIVO', 11), (102, 'Sur', 'Sur SA', 'ELIMINADO', 12), (103, 'Sin cuenta', 'SC SA', 'OPERATIVO', NULL);
    INSERT INTO "Persona" ("id", "identificadorTipo", "identificadorValor", "nombre", "userId", "inmobiliariaId", "updateAt") VALUES
        (201, 'DNI', '30000001', 'Cliente', 2, 101, '2025-01-05');
    INSERT INTO "Fraccion" ("id", "numero") VALUES (301, 1);
    INSERT INTO "Lote" ("id", "tipo", "estado", "fraccionId", "propietarioId", "numero") VALUES (401, 'LOTE_VENTA', 'RESERVADO', 301, 201, 1);
    INSERT INTO "Reserva" ("id", "numero", "fechaReserva", "loteId", "clienteId", "inmobiliariaId", "ofertaActual", "ofertaInicial", "updatedAt")
        VALUES (501, 'R-1', '2025-02-01', 401, 201, 101, 1000, 1000, '2025-02-01');`;
async function cargar(c: PrismaClient, sql: string) {
    for (const sentencia of sql.split(';').map((s) => s.trim()).filter(Boolean)) await c.$executeRawUnsafe(sentencia);
}
const comercial = (c: PrismaClient) => Promise.all(['Persona', 'Lote', 'Reserva'].map((t) => c.$queryRawUnsafe(`SELECT * FROM "${t}" ORDER BY "id"`)));

beforeAll(async () => {
    await verificarBaseDescartable();
    trabajo = mkdtempSync(path.join(tmpdir(), 'd41-migracion-'));
    mkdirSync(path.join(trabajo, 'prisma'));
    cpSync(path.join(BACKEND, 'prisma/schema.prisma'), path.join(trabajo, 'prisma/schema.prisma'));
    await borrarBases();
    await prisma.$executeRawUnsafe(`CREATE DATABASE "${PREVIA}"`);
    prepararMigraciones((n) => n < MIGRACION || n === 'migration_lock.toml');
    expect(aplicar(PREVIA)).toMatchObject({ codigo: 0 });
    await conBase(PREVIA, (c) => cargar(c, FIXTURES));
    for (const db of [COHERENTE, INCOHERENTE]) await prisma.$executeRawUnsafe(`CREATE DATABASE "${db}" TEMPLATE "${PREVIA}"`);
    prepararMigraciones(() => true);
}, 180000);

afterAll(async () => {
    await borrarBases();
    rmSync(trabajo, { recursive: true, force: true });
    await prisma.$disconnect();
});

test('datos coherentes: conserva ids, asociaciones y datos comerciales, y el esquema coincide con Prisma', async () => {
    const antes = await conBase(COHERENTE, comercial);
    expect(aplicar(COHERENTE)).toMatchObject({ codigo: 0 });

    await conBase(COHERENTE, async (c) => {
        // Las migraciones posteriores también se aplican: AI-080 agrega Reserva.monedaSena = moneda.
        const [personas, lotes, reservas] = antes as Array<Array<Record<string, unknown>>>;
        expect(await comercial(c)).toEqual([personas, lotes, reservas.map((r) => ({ ...r, monedaSena: r.moneda }))]);
        const usuarios = await c.user.findMany({ orderBy: { id: 'asc' } });
        expect(usuarios.map((u) => [u.id, u.role, u.inmobiliariaId, u.password])).toEqual([
            [1, 'ADMINISTRADOR', null, 'h1'], [2, 'TECNICO', null, 'h2'], [11, 'INMOBILIARIA', 101, 'h3'], [12, 'INMOBILIARIA', 102, 'h4'],
        ]);
        // Ya tenían contraseña: siguen entrando. La dada de baja conserva su cuenta.
        for (const u of usuarios) expect([u.estado, u.activadoAt]).toEqual(['ACTIVO', u.createdAt]);
        expect(await c.auditoriaUsuario.count()).toBe(0);

        const restricciones = await c.$queryRaw<Array<{ conname: string; convalidated: boolean }>>`
            SELECT conname, convalidated FROM pg_constraint
            WHERE conname IN ('User_rol_inmobiliaria_check', 'User_activacion_check', 'User_inmobiliariaId_fkey',
                              'AuditoriaUsuario_actorId_fkey', 'AuditoriaUsuario_targetUserId_fkey')`;
        expect(restricciones).toHaveLength(5);
        expect(restricciones.every((r) => r.convalidated)).toBe(true);
    });

    const diff = cli(COHERENTE, 'migrate', 'diff', '--from-url', urlDe(COHERENTE), '--to-schema-datamodel', 'prisma/schema.prisma', '--exit-code');
    expect(diff).toMatchObject({ codigo: 0 });
}, 180000);

test('datos incoherentes: se detiene con los ids, no cambia nada y se puede corregir y reintentar', async () => {
    await conBase(INCOHERENTE, (c) => cargar(c, `
        INSERT INTO "User" ("id", "username", "email", "password", "role") VALUES (13, 'huerfana', 'huerfana@x.test', 'h5', 'INMOBILIARIA');
        UPDATE "Inmobiliaria" SET "userId" = 2 WHERE "id" = 103`));
    const foto = (c: PrismaClient) => Promise.all(['User', 'Inmobiliaria'].map((t) => c.$queryRawUnsafe(`SELECT * FROM "${t}" ORDER BY "id"`)));
    const antes = await conBase(INCOHERENTE, foto);

    const fallo = aplicar(INCOHERENTE);
    expect(fallo.codigo).not.toBe(0);
    expect(fallo.salida).toContain('Usuarios INMOBILIARIA sin inmobiliaria (ids): 13.');
    expect(fallo.salida).toContain('Inmobiliarias vinculadas a un usuario con otro rol (ids): 103 (usuario 2, TECNICO).');
    expect(await conBase(INCOHERENTE, foto)).toEqual(antes);

    // Corrección manual de ejemplo: la inmobiliaria 103 era de la cuenta 13, no de la del técnico.
    await conBase(INCOHERENTE, (c) => cargar(c, `UPDATE "Inmobiliaria" SET "userId" = 13 WHERE "id" = 103`));
    expect(cli(INCOHERENTE, 'migrate', 'resolve', '--rolled-back', MIGRACION, ...ESQUEMA)).toMatchObject({ codigo: 0 });
    expect(aplicar(INCOHERENTE)).toMatchObject({ codigo: 0 });
    const corregido = await conBase(INCOHERENTE, (c) => c.user.findMany({ where: { id: { in: [2, 13] } }, orderBy: { id: 'asc' }, select: { id: true, inmobiliariaId: true } }));
    expect(corregido).toEqual([{ id: 2, inmobiliariaId: null }, { id: 13, inmobiliariaId: 103 }]);
}, 180000);
