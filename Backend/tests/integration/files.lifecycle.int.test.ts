import request from 'supertest';
import app from '../../src/app';
import { deleteFileById, purgeFileById, restoreFileById, sustituirArchivo } from '../../src/services/file.service';
import { getObjectStorage } from '../../src/storage';
import { authHeader, useTestWebEnv } from '../support/http';
import { PDF } from '../support/documentFiles';
import { crearLote, esperarBloqueados, prisma, resetDb, resultado, retenerLock } from './support/db';

jest.mock('../../src/storage', () => ({ getObjectStorage: jest.fn() }));

useTestWebEnv({ authIdentity: 'db', env: { DATABASE_URL: process.env.TEST_DATABASE_URL } });

const objetos = new Set<string>();
const borrar = async (path: string) => { objetos.delete(path); };
const deleteObject = jest.fn(borrar);
const hasObject = jest.fn(async (path: string) => objetos.has(path));
const putObject = jest.fn(async (path: string) => { objetos.add(path); });
let archivoId: number;
let otroId: number;
let adminId: number;
let gestorId: number;
let path: string;
let otroPath: string;

async function archivo(estadoOperativo: 'OPERATIVO' | 'ELIMINADO') {
    const { id } = await crearLote();
    const linkArchivo = `lote-${id}/PLANO/sintetico.pdf`;
    objetos.add(linkArchivo);
    return prisma.archivos.create({
        data: { nombreArchivo: 'sintetico.pdf', linkArchivo, tipo: 'PLANO', idLoteAsociado: id, estadoOperativo },
    });
}

beforeEach(async () => {
    await resetDb();
    objetos.clear();
    deleteObject.mockClear();
    hasObject.mockClear();
    putObject.mockClear();
    jest.mocked(getObjectStorage).mockReturnValue({ deleteObject, hasObject, putObject, getSignedReadUrl: jest.fn() });
    const [admin, gestor] = await prisma.$transaction([
        prisma.user.create({ data: { username: 'admin-test', email: 'admin@example.invalid', password: 'sin-login', role: 'ADMINISTRADOR' } }),
        prisma.user.create({ data: { username: 'gestor-test', email: 'gestor@example.invalid', password: 'sin-login', role: 'GESTOR' } }),
    ]);
    adminId = admin.id;
    gestorId = gestor.id;
    const eliminado = await archivo('ELIMINADO');
    const otro = await archivo('OPERATIVO');
    archivoId = eliminado.id;
    otroId = otro.id;
    path = eliminado.linkArchivo;
    otroPath = otro.linkArchivo;
});

afterEach(async () => {
    expect(objetos.has(otroPath)).toBe(true);
    expect(await prisma.archivos.findUnique({ where: { id: otroId } }))
        .toMatchObject({ linkArchivo: otroPath, estadoOperativo: 'OPERATIVO' });
});

afterAll(() => prisma.$disconnect());

const leer = (id = archivoId) => prisma.archivos.findUnique({ where: { id } });
const purgar = (id = archivoId, role = 'ADMINISTRADOR', sub = adminId) =>
    request(app).delete(`/api/files/${id}/purge`).set(authHeader(role, undefined, sub));
const restaurar = () => request(app).post(`/api/files/${archivoId}/restore`).set(authHeader('GESTOR', undefined, gestorId));

test('purgar un operativo responde 409 y conserva fila y objeto', async () => {
    await prisma.archivos.update({ where: { id: archivoId }, data: { estadoOperativo: 'OPERATIVO' } });
    const before = await leer();
    const res = await purgar();

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ success: false, code: 'CONFLICT' });
    expect(await leer()).toEqual(before);
    expect(objetos.has(path)).toBe(true);
    expect(deleteObject).not.toHaveBeenCalled();
});

test.each([false, true])('purga un eliminado incluso si el objeto ya estaba ausente (%s)', async (ausente) => {
    if (ausente) objetos.delete(path);
    expect((await purgar()).status).toBe(204);
    expect(await leer()).toBeNull();
    expect(objetos.has(path)).toBe(false);
    expect(deleteObject).toHaveBeenCalledTimes(1);
    expect((await purgar()).status).toBe(404);
    expect(deleteObject).toHaveBeenCalledTimes(1);
});

test('roles sin permiso, autenticación ausente e ID inexistente no tocan storage', async () => {
    expect((await purgar(archivoId, 'GESTOR', gestorId)).status).toBe(403);
    expect((await purgar(999, 'GESTOR', gestorId)).status).toBe(403);
    expect((await request(app).delete(`/api/files/${archivoId}/purge`)).status).toBe(401);
    expect((await purgar(999)).status).toBe(404);
    expect(deleteObject).not.toHaveBeenCalled();
    expect(await leer()).toMatchObject({ estadoOperativo: 'ELIMINADO' });
});

test('un fallo del proveedor devuelve 500 y permite reintentar con metadata intacta', async () => {
    const before = await leer();
    deleteObject.mockRejectedValueOnce(new Error('proveedor simulado caído'));
    const res = await purgar();
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ success: false, code: 'INTERNAL_ERROR', message: 'Error al purgar archivo' });
    expect(await leer()).toEqual(before);
    expect(objetos.has(path)).toBe(true);
    expect((await purgar()).status).toBe(204);
});

test('un fallo PostgreSQL al confirmar deja el eliminado, impide restaurar y permite reintentar', async () => {
    await prisma.$executeRaw`
        CREATE FUNCTION impedir_commit_purga_408() RETURNS trigger LANGUAGE plpgsql AS
        $$ BEGIN RAISE EXCEPTION 'fallo de confirmación simulado'; END; $$`;
    try {
        await prisma.$executeRaw`
            CREATE CONSTRAINT TRIGGER impedir_commit_purga_408
            AFTER DELETE ON "Archivos" DEFERRABLE INITIALLY DEFERRED
            FOR EACH ROW EXECUTE FUNCTION impedir_commit_purga_408()`;
        expect((await purgar()).status).toBe(500);
        expect(deleteObject).toHaveBeenCalledWith(path);
        expect(objetos.has(path)).toBe(false);
        expect(await leer()).toMatchObject({ estadoOperativo: 'ELIMINADO' });
        expect((await restaurar()).status).toBe(409);
        expect(await leer()).toMatchObject({ estadoOperativo: 'ELIMINADO' });
    } finally {
        await prisma.$executeRaw`DROP TRIGGER IF EXISTS impedir_commit_purga_408 ON "Archivos"`;
        await prisma.$executeRaw`DROP FUNCTION impedir_commit_purga_408()`;
    }
    expect((await purgar()).status).toBe(204);
    expect(await leer()).toBeNull();
});

// La primera operación entra al proveedor con la fila bloqueada; la segunda
// debe esperar en PostgreSQL antes de evaluar la precondición.
async function enProveedor<T, U>(
    stub: jest.Mock, implementation: (key: string) => Promise<unknown>,
    primero: () => Promise<T>, segundo: () => Promise<U>,
) {
    let entered!: () => void;
    const started = new Promise<void>((resolve) => { entered = resolve; });
    let release!: () => void;
    const barrier = new Promise<void>((resolve) => { release = resolve; });
    stub.mockImplementationOnce(async (key: string) => {
        entered();
        await barrier;
        return implementation(key);
    });
    const a = resultado(primero());
    let b: ReturnType<typeof resultado<U>> | undefined;
    try {
        await Promise.race([started, a.then(() => { throw new Error('La operación terminó antes de entrar al proveedor'); })]);
        b = resultado(segundo());
        await esperarBloqueados(1);
    } finally {
        release();
        await Promise.all([a, b]);
    }
    return [await a, await b!] as const;
}

test.each(['purga', 'restauración'])('con purga primero, la %s concurrente encuentra la fila ausente', async (segunda) => {
    const [a, b] = await enProveedor(deleteObject, borrar, () => purgeFileById(archivoId),
        async () => {
            if (segunda === 'purga') await purgeFileById(archivoId);
            else await restoreFileById(archivoId);
        });
    expect(a.ok).toBe(true);
    expect(b).toMatchObject({ ok: false, error: { statusCode: 404 } });
    expect(deleteObject).toHaveBeenCalledTimes(1);
    expect(hasObject).not.toHaveBeenCalled();
    expect(await leer()).toBeNull();
    expect(objetos.has(path)).toBe(false);
});

test('si restaura primero, la purga concurrente devuelve 409 sin borrar', async () => {
    const [a, b] = await enProveedor(hasObject, async (key) => objetos.has(key),
        () => restoreFileById(archivoId), () => purgeFileById(archivoId));
    expect(a.ok).toBe(true);
    expect(b).toMatchObject({ ok: false, error: { statusCode: 409 } });
    expect(deleteObject).not.toHaveBeenCalled();
    expect(await leer()).toMatchObject({ estadoOperativo: 'OPERATIVO' });
    expect(objetos.has(path)).toBe(true);
});

test.each(['baja', 'sustitución'])('si %s se confirma antes, la purga solo borra el objeto anterior', async (cambio) => {
    await prisma.archivos.update({ where: { id: archivoId }, data: { estadoOperativo: 'OPERATIVO' } });
    const gate = retenerLock((tx) => tx.$queryRaw`SELECT "id" FROM "Archivos" WHERE "id" = ${archivoId} FOR UPDATE`);
    await gate.tomado;
    const modificar = async () => {
        if (cambio === 'baja') return deleteFileById(archivoId);
        return sustituirArchivo(archivoId, {
            originalname: 'nuevo.pdf', buffer: PDF, mimetype: 'application/pdf', size: PDF.length,
        }, null, undefined, { role: 'ADMINISTRADOR' });
    };
    const a = resultado(modificar());
    let b: ReturnType<typeof resultado<void>> | undefined;
    try {
        await esperarBloqueados(1);
        b = resultado(purgeFileById(archivoId));
        await esperarBloqueados(2);
    } finally {
        gate.liberar();
        await gate.terminado;
        await Promise.all([a, b]);
    }
    const result = await a;
    expect(result.ok).toBe(true);
    expect((await b!)?.ok).toBe(true);
    expect(deleteObject.mock.calls).toEqual([[path]]);
    expect(await leer()).toBeNull();
    if (result.ok && result.value) {
        expect(objetos.has(result.value.url)).toBe(true);
        expect(await leer(result.value.id)).toMatchObject({ estadoOperativo: 'OPERATIVO' });
    }
});
