// Administración de usuarios: GESTOR solo administra TECNICO e INMOBILIARIA y no escala privilegios
// (app real + service real, Prisma mockeado).
//
// authorize('ADMINISTRADOR', 'GESTOR') no alcanza: dentro de la misma ruta hay operaciones
// permitidas y prohibidas según el actor, el usuario objetivo y el rol pedido.
jest.mock('../../../src/config/prisma', () => {
    const cliente: any = {
        user: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn(), count: jest.fn() },
        auditoriaUsuario: { create: jest.fn() },
        sesion: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
        $executeRaw: jest.fn(),
        $queryRaw: jest.fn(),
    };
    cliente.$transaction = jest.fn((fn: (tx: unknown) => unknown) => fn(cliente));
    return { __esModule: true, default: cliente };
});

jest.mock('../../../src/services/password.service', () => ({
    hashPassword: jest.fn().mockResolvedValue('hashed'),
}));

import request from 'supertest';
import app from '../../../src/app';
import prismaReal from '../../../src/config/prisma';
import { authHeader, useTestWebEnv } from '../../support/http';

const prisma = prismaReal as unknown as {
    user: Record<'findUnique' | 'create' | 'update' | 'count', jest.Mock>;
    auditoriaUsuario: { create: jest.Mock };
    $queryRaw: jest.Mock;
};

useTestWebEnv();

// Usuarios existentes en el escenario (el actor GESTOR es el id 1).
const ACTIVA = { estado: 'ACTIVO', activadoAt: new Date('2026-01-01'), inmobiliariaId: null };
const USUARIOS: Record<number, { id: number; username: string; email: string; role: string } & typeof ACTIVA> = {
    1: { id: 1, username: 'gestor', email: 'gestor@mail.com', role: 'GESTOR', ...ACTIVA },
    2: { id: 2, username: 'admin', email: 'admin@mail.com', role: 'ADMINISTRADOR', ...ACTIVA },
    3: { id: 3, username: 'tecnico', email: 'tecnico@mail.com', role: 'TECNICO', ...ACTIVA },
    4: { id: 4, username: 'gestor-2', email: 'gestor2@mail.com', role: 'GESTOR', ...ACTIVA },
};

beforeEach(() => {
    prisma.user.findUnique.mockImplementation(({ where }: { where: { id?: number; email?: string } }) => {
        if (where.id !== undefined) return Promise.resolve(USUARIOS[where.id] ?? null);
        return Promise.resolve(null); // email libre para altas
    });
    prisma.user.create.mockImplementation(({ data }: { data: object }) => Promise.resolve({ id: 10, ...data }));
    prisma.user.update.mockImplementation(({ where, data }: { where: { id: number }; data: object }) =>
        Promise.resolve({ ...USUARIOS[where.id], ...data }),
    );
    prisma.$queryRaw.mockResolvedValue([{ estadoOperativo: 'OPERATIVO' }]);
});

afterEach(() => {
    jest.clearAllMocks();
});

const ADMIN = authHeader('ADMINISTRADOR', undefined, 2);
const GESTOR = authHeader('GESTOR', undefined, 1);

const alta = (rol: string) => ({ username: `nuevo-${rol.toLowerCase()}`, password: 'clave-segura', email: `${rol.toLowerCase()}@mail.com`, rol, ...(rol === 'INMOBILIARIA' && { inmobiliariaId: 4 }) });

describe('ADMINISTRADOR administra cualquier usuario', () => {
    test.each(['ADMINISTRADOR', 'GESTOR', 'TECNICO', 'INMOBILIARIA'])('crear %s → 201', async (rol) => {
        const res = await request(app).post('/api/usuarios').set(ADMIN).send(alta(rol));
        expect(res.status).toBe(201);
        expect(prisma.user.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ role: rol }) }));
    });

    test('editar un ADMINISTRADOR existente → 200', async () => {
        const res = await request(app).put('/api/usuarios/2').set(ADMIN).send({ username: 'admin-2' });
        expect(res.status).toBe(200);
        expect(prisma.user.update).toHaveBeenCalledTimes(1);
    });

    test('promover un usuario a ADMINISTRADOR → 200', async () => {
        const res = await request(app).put('/api/usuarios/3').set(ADMIN).send({ rol: 'ADMINISTRADOR' });
        expect(res.status).toBe(200);
        expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ role: 'ADMINISTRADOR' }) }));
    });

    test('desactivar a un GESTOR → 200', async () => {
        const res = await request(app).patch('/api/usuarios/1/desactivar').set(ADMIN);
        expect(res.status).toBe(200);
        expect(prisma.user.update).toHaveBeenCalledWith(expect.objectContaining({ data: { estado: 'INACTIVO' } }));
    });
});

describe('GESTOR administra solo cuentas TECNICO e INMOBILIARIA', () => {
    test.each(['TECNICO', 'INMOBILIARIA'])('crear usuario %s → 201', async (rol) => {
        const res = await request(app).post('/api/usuarios').set(GESTOR).send(alta(rol));
        expect(res.status).toBe(201);
        expect(prisma.user.create).toHaveBeenCalledTimes(1);
    });

    test('editar y desactivar un TECNICO → 200', async () => {
        expect((await request(app).put('/api/usuarios/3').set(GESTOR).send({ username: 'tecnico-2' })).status).toBe(200);
        expect((await request(app).patch('/api/usuarios/3/desactivar').set(GESTOR)).status).toBe(200);
        expect(prisma.user.update).toHaveBeenCalledTimes(2);
    });

    test('cambiar un TECNICO a INMOBILIARIA → 200', async () => {
        const res = await request(app).put('/api/usuarios/3').set(GESTOR).send({ rol: 'INMOBILIARIA', inmobiliariaId: 4 });
        expect(res.status).toBe(200);
    });

    test('editar usuario inexistente → 404', async () => {
        const res = await request(app).put('/api/usuarios/99').set(GESTOR).send({ username: 'x' });
        expect(res.status).toBe(404);
    });
});

describe('GESTOR no escala privilegios → 403 sin escrituras', () => {
    const PRIVILEGIADAS = [2, 4]; // un ADMINISTRADOR y otro GESTOR

    function sinEscrituras() {
        expect(prisma.user.create).not.toHaveBeenCalled();
        expect(prisma.user.update).not.toHaveBeenCalled();
        expect(prisma.auditoriaUsuario.create).not.toHaveBeenCalled();
    }

    test.each(['ADMINISTRADOR', 'GESTOR'])('crear un %s', async (rol) => {
        expect((await request(app).post('/api/usuarios').set(GESTOR).send(alta(rol))).status).toBe(403);
        sinEscrituras();
    });

    test.each([
        ['otro usuario a ADMINISTRADOR', 3, 'ADMINISTRADOR'],
        ['otro usuario a GESTOR', 3, 'GESTOR'],
        ['a sí mismo a ADMINISTRADOR', 1, 'ADMINISTRADOR'],
    ])('promover %s', async (_caso, id, rol) => {
        expect((await request(app).put(`/api/usuarios/${id}`).set(GESTOR).send({ rol })).status).toBe(403);
        sinEscrituras();
    });

    test.each([
        ['username', { username: 'otro' }],
        ['email', { email: 'tomado@mail.com' }],
        ['password', { password: 'nueva-clave' }],
        ['rol (degradar)', { rol: 'TECNICO' }],
    ])('modificar una cuenta ADMINISTRADOR o GESTOR (%s)', async (_campo, body) => {
        for (const id of PRIVILEGIADAS) {
            expect((await request(app).put(`/api/usuarios/${id}`).set(GESTOR).send(body)).status).toBe(403);
        }
        sinEscrituras();
    });

    test.each(['desactivar', 'reactivar'])('%s una cuenta ADMINISTRADOR o GESTOR', async (accion) => {
        for (const id of PRIVILEGIADAS) {
            expect((await request(app).patch(`/api/usuarios/${id}/${accion}`).set(GESTOR)).status).toBe(403);
        }
        sinEscrituras();
    });
});

test.each(['TECNICO', 'INMOBILIARIA'])('%s no administra cuentas → 403', async (rol) => {
    const yo = authHeader(rol, rol === 'INMOBILIARIA' ? 4 : undefined);
    const respuestas = [
        await request(app).get('/api/usuarios').set(yo),
        await request(app).post('/api/usuarios').set(yo).send(alta('TECNICO')),
        await request(app).put('/api/usuarios/3').set(yo).send({ username: 'x' }),
        await request(app).patch('/api/usuarios/3/desactivar').set(yo),
        await request(app).patch('/api/usuarios/3/reactivar').set(yo),
    ];
    expect(respuestas.map((r) => r.status)).toEqual([403, 403, 403, 403, 403]);
});

test('no existe el borrado físico: DELETE /api/usuarios/:id → 404 de ruta', async () => {
    const res = await request(app).delete('/api/usuarios/3').set(ADMIN);
    expect(res.status).toBe(404);
    expect(res.body.message).toBe('Ruta no encontrada');
});
