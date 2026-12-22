// Migración 20261221120000_sesion_dispositivo_enlace_restrict (D4.3C, AI-081) sobre datos del modelo
// anterior: sesiones vigentes, cerradas y vencidas, y enlaces abiertos, usados y revocados.
import type { PrismaClient } from '../../src/generated/prisma';
import { prisma, verificarBaseDescartable } from './support/db';
import { cargar, entornoDeMigraciones } from './support/migraciones';

const MIGRACION = '20261221120000_sesion_dispositivo_enlace_restrict';
const m = entornoDeMigraciones('d43c');
const [PREVIA, MIGRADA] = ['previa', 'migrada'].map((s) => m.nombre(s));

// Hora fija de la base: las filas no dependen del reloj del test.
const FIXTURES = `
    INSERT INTO "User" ("id", "username", "email", "password", "role", "estado", "activadoAt") VALUES
        (1, 'admin', 'admin@x.test', 'h1', 'ADMINISTRADOR', 'ACTIVO', '2026-12-01'),
        (2, 'tecnico', 'tecnico@x.test', 'h2', 'TECNICO', 'ACTIVO', '2026-12-01');
    INSERT INTO "Sesion" ("id", "userId", "tokenHash", "createdAt", "lastActivityAt", "expiresAt", "revokedAt") VALUES
        (10, 2, 'hash-vigente', '2026-12-20 10:00', '2026-12-20 10:20', '2026-12-20 22:00', NULL),
        (11, 2, 'hash-cerrada', '2026-12-20 09:00', '2026-12-20 09:10', '2026-12-20 21:00', '2026-12-20 09:15'),
        (12, 1, 'hash-vencida', '2026-12-01 09:00', '2026-12-01 09:00', '2026-12-01 21:00', NULL);
    INSERT INTO "EnlaceAcceso" ("id", "userId", "tipo", "tokenHash", "createdById", "createdAt", "expiresAt", "consumedAt", "revokedAt") VALUES
        (20, 2, 'RECUPERACION', 'enlace-abierto', 1, '2026-12-20 10:00', '2026-12-20 10:30', NULL, NULL),
        (21, 2, 'ACTIVACION', 'enlace-usado', 1, '2026-12-01 10:00', '2026-12-03 10:00', '2026-12-01 11:00', NULL),
        (22, 2, 'RECUPERACION', 'enlace-revocado', 1, '2026-12-10 10:00', '2026-12-10 10:30', NULL, '2026-12-10 10:05')`;

const filas = (c: PrismaClient, tabla: string) => c.$queryRawUnsafe<Array<Record<string, unknown>>>(`SELECT * FROM "${tabla}" ORDER BY "id"`);

beforeAll(async () => {
    await verificarBaseDescartable();
    await m.preparar();
    await prisma.$executeRawUnsafe(`CREATE DATABASE "${PREVIA}"`);
    m.prepararMigraciones(m.hasta(MIGRACION));
    expect(m.aplicar(PREVIA)).toMatchObject({ codigo: 0 });
    await m.conBase(PREVIA, (c) => cargar(c, FIXTURES));
    await prisma.$executeRawUnsafe(`CREATE DATABASE "${MIGRADA}" TEMPLATE "${PREVIA}"`);
    m.prepararMigraciones(() => true);
}, 180000);

afterAll(async () => {
    await m.limpiar();
    await prisma.$disconnect();
});

test('conserva sesiones y enlaces, las sesiones quedan sin dispositivo y el esquema coincide con Prisma', async () => {
    const [sesiones, enlaces] = await m.conBase(MIGRADA, (c) => Promise.all([filas(c, 'Sesion'), filas(c, 'EnlaceAcceso')]));
    expect(m.aplicar(MIGRADA)).toMatchObject({ codigo: 0 });

    await m.conBase(MIGRADA, async (c) => {
        // Mismos plazos, actividad y revocaciones: cada sesión conserva su vigencia.
        expect(await filas(c, 'Sesion')).toEqual(sesiones.map((s) => ({ ...s, dispositivo: null })));
        expect(await filas(c, 'EnlaceAcceso')).toEqual(enlaces);

        const [columna] = await c.$queryRaw<Array<{ data_type: string; character_maximum_length: number; is_nullable: string; column_default: string | null }>>`
            SELECT data_type, character_maximum_length, is_nullable, column_default FROM information_schema.columns
            WHERE table_name = 'Sesion' AND column_name = 'dispositivo'`;
        expect(columna).toEqual({ data_type: 'character varying', character_maximum_length: 80, is_nullable: 'YES', column_default: null });

        // Solo cambia la del emisor; el resto de las restricciones de enlaces y sesiones sigue igual y validado.
        const restricciones = await c.$queryRaw<Array<{ conname: string; alBorrar: string | null; convalidated: boolean }>>`
            SELECT conname, CASE WHEN contype = 'f' THEN confdeltype::text END AS "alBorrar", convalidated FROM pg_constraint
            WHERE conrelid IN ('"EnlaceAcceso"'::regclass, '"Sesion"'::regclass) AND contype IN ('f', 'c')
            ORDER BY conname`;
        expect(restricciones).toEqual([
            { conname: 'EnlaceAcceso_createdById_fkey', alBorrar: 'r', convalidated: true },
            { conname: 'EnlaceAcceso_fechas_check', alBorrar: null, convalidated: true },
            { conname: 'EnlaceAcceso_userId_fkey', alBorrar: 'c', convalidated: true },
            { conname: 'Sesion_userId_fkey', alBorrar: 'c', convalidated: true },
        ]);
        const [parcial] = await c.$queryRaw<Array<{ indexdef: string }>>`SELECT indexdef FROM pg_indexes WHERE indexname = 'EnlaceAcceso_abierto_key'`;
        expect(parcial.indexdef).toMatch(/UNIQUE INDEX .* WHERE \(\("consumedAt" IS NULL\) AND \("revokedAt" IS NULL\)\)/);
    });

    expect(m.diferencias(MIGRADA)).toMatchObject({ codigo: 0 });
}, 180000);

describe('después de migrar', () => {
    // El test anterior la migró; estos dependen de ese estado.
    const enMigrada = <T>(fn: (c: PrismaClient) => Promise<T>) => m.conBase(MIGRADA, fn);
    const error = async (p: Promise<unknown>) => {
        try {
            await p;
        } catch (e) {
            return String(e);
        }
        throw new Error('se esperaba un error');
    };

    test('el backend anterior sigue escribiendo sesiones: sin nombrar la columna nueva, queda nula', async () => {
        await enMigrada(async (c) => {
            await c.$executeRawUnsafe(`INSERT INTO "Sesion" ("userId", "tokenHash", "expiresAt") VALUES (2, 'hash-backend-anterior', now() + interval '12 hours')`);
            const [fila] = await c.$queryRawUnsafe<Array<{ dispositivo: string | null }>>(`SELECT "dispositivo" FROM "Sesion" WHERE "tokenHash" = 'hash-backend-anterior'`);
            expect(fila.dispositivo).toBeNull();
            expect(await error(c.$executeRawUnsafe(`UPDATE "Sesion" SET "dispositivo" = '${'x'.repeat(81)}' WHERE "id" = 10`))).toMatch(/too long|demasiado largo/);
        });
    });

    test('borrar al emisor de un enlace falla y no borra nada; borrar al destinatario sigue arrastrando sus enlaces y sesiones', async () => {
        await enMigrada(async (c) => {
            expect(await error(c.$executeRawUnsafe(`DELETE FROM "User" WHERE "id" = 1`))).toContain('EnlaceAcceso_createdById_fkey');
            expect((await filas(c, 'EnlaceAcceso')).map((e) => e.id)).toEqual([20, 21, 22]);

            await c.$executeRawUnsafe(`DELETE FROM "User" WHERE "id" = 2`);
            expect(await filas(c, 'EnlaceAcceso')).toEqual([]);
            expect((await filas(c, 'Sesion')).map((s) => s.id)).toEqual([12]);
        });
    });

    test('el índice único parcial sigue impidiendo dos enlaces abiertos del mismo tipo', async () => {
        await enMigrada(async (c) => {
            await cargar(c, `
                INSERT INTO "User" ("id", "username", "email", "password", "role", "estado", "activadoAt") VALUES (3, 'otro', 'otro@x.test', 'h3', 'TECNICO', 'ACTIVO', now());
                INSERT INTO "EnlaceAcceso" ("userId", "tipo", "tokenHash", "createdById", "expiresAt") VALUES (3, 'RECUPERACION', 'a', 1, now() + interval '30 minutes')`);
            expect(await error(c.$executeRawUnsafe(
                `INSERT INTO "EnlaceAcceso" ("userId", "tipo", "tokenHash", "createdById", "expiresAt") VALUES (3, 'RECUPERACION', 'b', 1, now() + interval '30 minutes')`,
            ))).toMatch(/23505.*Key \(\\?"userId\\?", tipo\)=\(3, RECUPERACION\)/s);
        });
    });
});
