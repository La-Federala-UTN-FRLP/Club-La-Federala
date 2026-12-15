import request from 'supertest';
import app from '../../src/app';
import { getObjectStorage } from '../../src/storage';
import { authHeader, useTestWebEnv } from '../support/http';
import { crearLote, prisma, resetDb } from './support/db';

jest.mock('../../src/storage', () => ({
    ...jest.requireActual('../../src/storage'),
    getObjectStorage: jest.fn(),
}));

useTestWebEnv({ authIdentity: 'db', env: { DATABASE_URL: process.env.TEST_DATABASE_URL } });

import { DOCUMENTOS_INCOMPATIBLES, PDF } from '../support/documentFiles';
const objetos = new Map<string, Buffer>();
const putObject = jest.fn(async (path: string, data: Buffer) => { objetos.set(path, data); });
const deleteObject = jest.fn(async (path: string) => { objetos.delete(path); });
const OBJETO_EXISTENTE = 'lote-existente/PLANO/existente.pdf';
let loteExistente: number;
let gestorId: number;
let archivoExistente: number;

function subir(loteId: number, tipo = 'PLANO', ventaId?: number) {
    const req = request(app).post('/api/files').set(authHeader('GESTOR', undefined, gestorId))
        .field('idLoteAsociado', String(loteId)).field('tipo', tipo);
    if (ventaId !== undefined) req.field('ventaId', String(ventaId));
    return req.attach('file', PDF, { filename: 'plano.pdf', contentType: 'application/pdf' });
}

beforeEach(async () => {
    await resetDb();
    objetos.clear();
    objetos.set(OBJETO_EXISTENTE, PDF);
    putObject.mockClear();
    deleteObject.mockClear();
    jest.mocked(getObjectStorage).mockReturnValue({ putObject, deleteObject, getSignedReadUrl: jest.fn(), hasObject: jest.fn() });

    const gestor = await prisma.user.create({
        data: { username: 'gestor-test', email: 'test@example.com', password: 'sin-login', role: 'GESTOR', estado: 'ACTIVO', activadoAt: new Date() },
    });
    gestorId = gestor.id;

    const lote = await crearLote();
    loteExistente = lote.id;
    const archivo = await prisma.archivos.create({
        data: { nombreArchivo: 'existente.pdf', linkArchivo: OBJETO_EXISTENTE, tipo: 'PLANO', idLoteAsociado: loteExistente },
    });
    archivoExistente = archivo.id;
});

afterAll(() => prisma.$disconnect());

async function verificarArchivoExistenteIntacto() {
    expect([...objetos.keys()]).toEqual([OBJETO_EXISTENTE]);
    expect(await prisma.archivos.findMany({ select: { linkArchivo: true, idLoteAsociado: true } })).toEqual([
        { linkArchivo: OBJETO_EXISTENTE, idLoteAsociado: loteExistente },
    ]);
}

test.each([['PLANO', undefined], ['BOLETO', 1]] as const)(
    'lote inexistente con %s devuelve 404 antes de escribir en storage',
    async (tipo, ventaId) => {
        const res = await subir(2147480000, tipo, ventaId);

        await verificarArchivoExistenteIntacto();
        expect({ status: res.status, body: res.body }).toEqual({
            status: 404,
            body: { success: false, code: 'NOT_FOUND', message: 'Lote no encontrado' },
        });
        expect(putObject).not.toHaveBeenCalled();
        expect(deleteObject).not.toHaveBeenCalled();
    },
);

test('si el lote se borra durante la subida, el objeto nuevo se limpia y el alta responde 404', async () => {
    const lote = await crearLote();
    putObject.mockImplementationOnce(async (path, data) => {
        objetos.set(path, data);
        await prisma.lote.delete({ where: { id: lote.id } });
    });

    const res = await subir(lote.id);

    await verificarArchivoExistenteIntacto();
    expect(putObject).toHaveBeenCalledTimes(1);
    expect(deleteObject).toHaveBeenCalledTimes(1);
    expect(deleteObject).toHaveBeenCalledWith(putObject.mock.calls[0][0]);
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ success: false, code: 'NOT_FOUND', message: 'Lote no encontrado' });
});

test('un lote existente admite un PLANO y guarda su metadata y objeto', async () => {
    const res = await subir(loteExistente);

    expect(res.status).toBe(201);
    const fila = await prisma.archivos.findUniqueOrThrow({ where: { id: res.body.data.id } });
    expect(fila.idLoteAsociado).toBe(loteExistente);
    expect(objetos.get(fila.linkArchivo)).toEqual(PDF);
    expect(deleteObject).not.toHaveBeenCalled();
});

test('una venta inexistente para un lote existente conserva el 400', async () => {
    const res = await subir(loteExistente, 'BOLETO', 1);

    expect(res.status).toBe(400);
    expect(res.body).toEqual({ success: false, code: 'BAD_REQUEST', message: 'Venta no encontrada' });
    expect(putObject).not.toHaveBeenCalled();
    await verificarArchivoExistenteIntacto();
});

test.each(DOCUMENTOS_INCOMPATIBLES)('subida y sustitución rechazan %s antes de escribir', async (_caso, filename, contentType, buffer) => {
    const auth = authHeader('GESTOR', undefined, gestorId);
    const subida = await request(app).post('/api/files').set(auth)
        .field('idLoteAsociado', String(loteExistente)).field('tipo', 'PLANO')
        .attach('file', buffer, { filename, contentType });
    const sustitucion = await request(app).post(`/api/files/${archivoExistente}/sustituir`).set(auth)
        .attach('file', buffer, { filename, contentType });

    for (const res of [subida, sustitucion]) {
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({ success: false, code: 'BAD_REQUEST' });
    }
    expect(putObject).not.toHaveBeenCalled();
    expect(deleteObject).not.toHaveBeenCalled();
    await verificarArchivoExistenteIntacto();
    expect(await prisma.archivos.findUnique({ where: { id: archivoExistente } }))
        .toMatchObject({ estadoOperativo: 'OPERATIVO', fechaBaja: null });
});
