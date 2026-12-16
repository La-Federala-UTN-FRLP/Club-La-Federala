// authenticate: la sesión dice quién es; su rol, inmobiliaria y estado salen de la base en cada request.
// (app real, authenticate real, consulta de identidad real con Prisma mockeado.)
jest.mock('../../../src/config/prisma', () => ({
    user: { findUnique: jest.fn() },
    prioridad: { findMany: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
}));

jest.mock('../../../src/services/lote.service', () => ({
    getAllLotes: jest.fn(),
}));

jest.mock('../../../src/services/usuario.service', () => ({
    getAllUsers: jest.fn(),
    desactivarUsuario: jest.fn(),
}));

import request from 'supertest';
import app from '../../../src/app';
import prismaReal from '../../../src/config/prisma';
import { getAllLotes } from '../../../src/services/lote.service';
import { getAllUsers, desactivarUsuario } from '../../../src/services/usuario.service';
import { sessionHeader, useTestWebEnv } from '../../support/http';

const prisma = prismaReal as unknown as {
    user: { findUnique: jest.Mock };
    prioridad: { findMany: jest.Mock; findUnique: jest.Mock; update: jest.Mock };
};
const getAllLotesMock = getAllLotes as jest.Mock;
const getAllUsersMock = getAllUsers as jest.Mock;
const desactivarMock = desactivarUsuario as jest.Mock;

useTestWebEnv({ authIdentity: 'db' });

let consoleSpies: jest.SpyInstance[] = [];

beforeEach(() => {
    getAllLotesMock.mockResolvedValue({ lotes: [], total: 0 });
    getAllUsersMock.mockResolvedValue([]);
    desactivarMock.mockResolvedValue({ message: 'ok' });
    consoleSpies = (['log', 'info', 'warn', 'error', 'debug'] as const).map((m) =>
        jest.spyOn(console, m).mockImplementation(() => undefined),
    );
});

afterEach(() => {
    jest.resetAllMocks();
    consoleSpies.forEach((s) => s.mockRestore());
});

/** Fila que devuelve la consulta de identidad (forma del select de User + relación inmobiliaria). */
function dbUser(id: number, role: string, inmobiliariaId: number | null = null) {
    return { id, email: `user${id}@mail.com`, role, estado: 'ACTIVO', inmobiliaria: inmobiliariaId == null ? null : { id: inmobiliariaId, estadoOperativo: 'OPERATIVO' } };
}

function consoleOutput(): string {
    return consoleSpies.flatMap((s) => s.mock.calls).map((args) => args.join(' ')).join('\n');
}

const SIN_SESION = {
    success: false,
    code: 'UNAUTHORIZED',
    message: 'No hay una sesión válida. Iniciá sesión nuevamente.',
    error: 'No hay una sesión válida. Iniciá sesión nuevamente.',
};

// La respuesta es la misma que sin sesión: no revela en qué estado quedó la cuenta.
test.each([
    ['ya no existe', null],
    ['está PENDIENTE_ACTIVACION', { ...dbUser(7, 'ADMINISTRADOR'), estado: 'PENDIENTE_ACTIVACION' }],
    ['está INACTIVO', { ...dbUser(7, 'ADMINISTRADOR'), estado: 'INACTIVO' }],
])('sesión de un usuario que %s → 401 genérico, sin ejecutar la ruta', async (_caso, fila) => {
    prisma.user.findUnique.mockResolvedValue(fila);
    const headers = sessionHeader(7);

    const res = await request(app).get('/api/lotes').set(headers);

    expect(res.status).toBe(401);
    expect(res.body).toEqual(SIN_SESION);
    expect(getAllLotesMock).not.toHaveBeenCalled();
    expect(consoleOutput()).not.toContain(headers.Cookie.split('=')[1]);
});

describe('consulta de identidad', () => {
    test('no lee la password', async () => {
        prisma.user.findUnique.mockResolvedValue(dbUser(7, 'ADMINISTRADOR'));

        await request(app).get('/api/lotes').set(sessionHeader(7));

        expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
        const args = prisma.user.findUnique.mock.calls[0][0];
        expect(args.select).toBeDefined();
        expect(args.select).not.toHaveProperty('password');
        expect(args).not.toHaveProperty('include');
    });

    test('si la DB falla no se responde 401 ni se deja pasar el request', async () => {
        prisma.user.findUnique.mockRejectedValue(new Error('db caída'));
        const res = await request(app).get('/api/lotes').set(sessionHeader(7));
        expect(res.status).toBe(500);
        expect(getAllLotesMock).not.toHaveBeenCalled();
    });
});

describe('rol vigente desde la DB', () => {
    test('TECNICO → GET /api/usuarios 403', async () => {
        prisma.user.findUnique.mockResolvedValue(dbUser(7, 'TECNICO'));
        const res = await request(app).get('/api/usuarios').set(sessionHeader(7));
        expect(res.status).toBe(403);
        expect(getAllUsersMock).not.toHaveBeenCalled();
    });

    test('TECNICO → PATCH /api/usuarios/3/desactivar 403', async () => {
        prisma.user.findUnique.mockResolvedValue(dbUser(7, 'TECNICO'));
        const res = await request(app).patch('/api/usuarios/3/desactivar').set(sessionHeader(7));
        expect(res.status).toBe(403);
        expect(desactivarMock).not.toHaveBeenCalled();
    });

    test('GESTOR → GET /api/usuarios 200', async () => {
        prisma.user.findUnique.mockResolvedValue(dbUser(7, 'GESTOR'));
        const res = await request(app).get('/api/usuarios').set(sessionHeader(7));
        expect(res.status).toBe(200);
        expect(getAllUsersMock).toHaveBeenCalledTimes(1);
    });
});

describe('tenant vigente desde la DB (Prioridades, service real)', () => {
    function prioridad(inmobiliariaId: number) {
        return { id: 77, estado: 'CANCELADA', estadoOperativo: 'OPERATIVO', ownerType: 'INMOBILIARIA', inmobiliariaId };
    }

    test('inmobiliaria 8 en la DB → el listado filtra por 8', async () => {
        prisma.user.findUnique.mockResolvedValue(dbUser(20, 'INMOBILIARIA', 8));
        prisma.prioridad.findMany.mockResolvedValue([]);

        const res = await request(app).get('/api/prioridades').set(sessionHeader(20));

        expect(res.status).toBe(200);
        expect(prisma.prioridad.findMany.mock.calls[0][0].where.inmobiliariaId).toBe(8);
    });

    test('inmobiliaria 8 en la DB → eliminar prioridad del tenant 5 → 403 sin update', async () => {
        prisma.user.findUnique.mockResolvedValue(dbUser(20, 'INMOBILIARIA', 8));
        prisma.prioridad.findUnique.mockResolvedValue(prioridad(5));

        const res = await request(app).patch('/api/prioridades/77/eliminar').set(sessionHeader(20));

        expect(res.status).toBe(403);
        expect(prisma.prioridad.update).not.toHaveBeenCalled();
    });

    test('inmobiliaria 8 en la DB → eliminar prioridad del tenant 8 → 200', async () => {
        prisma.user.findUnique.mockResolvedValue(dbUser(20, 'INMOBILIARIA', 8));
        prisma.prioridad.findUnique.mockResolvedValue(prioridad(8));
        prisma.prioridad.update.mockResolvedValue(prioridad(8));

        const res = await request(app).patch('/api/prioridades/77/eliminar').set(sessionHeader(20));

        expect(res.status).toBe(200);
        expect(prisma.prioridad.update).toHaveBeenCalledTimes(1);
    });

    test('INMOBILIARIA sin inmobiliaria en la DB → la cuenta no es operativa: 401', async () => {
        prisma.user.findUnique.mockResolvedValue(dbUser(20, 'INMOBILIARIA', null));

        const res = await request(app).get('/api/prioridades').set(sessionHeader(20));

        expect(res.status).toBe(401);
        expect(prisma.prioridad.findMany).not.toHaveBeenCalled();
    });
});
