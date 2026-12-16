// Regresión de seguridad de logging: ningún request debe dejar en stdout/stderr
// credenciales, tokens ni payloads de negocio. Se espían todos los métodos de console
// y se busca el valor sensible en la salida serializada.
jest.mock('../../../src/services/auth.service', () => ({
    login: jest.fn(),
}));

jest.mock('../../../src/services/usuario.service', () => ({
    createUser: jest.fn(),
}));

jest.mock('../../../src/services/reserva.service', () => ({
    createReserva: jest.fn(),
}));

import { inspect } from 'util';
import request from 'supertest';
import { z } from 'zod';
import type { NextFunction, Request, Response } from 'express';
import app from '../../../src/app';
import { authHeader, CSRF, sessionHeader, useTestWebEnv } from '../../support/http';
import { validate } from '../../../src/middlewares/validation.middleware';
import { createReservaController } from '../../../src/controllers/reserva.controller';
import { login } from '../../../src/services/auth.service';
import { createUser } from '../../../src/services/usuario.service';
import { createReserva } from '../../../src/services/reserva.service';

const SECRET_PASSWORD = 'super-secret-logging-test-123';
const LOGIN_EMAIL = 'logging.test@example.com';

const loginMock = login as jest.Mock;
const createUserMock = createUser as jest.Mock;
const createReservaMock = createReserva as jest.Mock;

const CONSOLE_METHODS = ['log', 'info', 'warn', 'error', 'debug'] as const;
let consoleSpies: jest.SpyInstance[] = [];

function consoleOutput(): string {
    return consoleSpies
        .flatMap((spy) => spy.mock.calls)
        .map((args: unknown[]) =>
            args.map((a) => (typeof a === 'string' ? a : inspect(a, { depth: null }))).join(' '),
        )
        .join('\n');
}

useTestWebEnv();

beforeEach(() => {
    consoleSpies = CONSOLE_METHODS.map((method) =>
        jest.spyOn(console, method).mockImplementation(() => undefined),
    );
    loginMock.mockReset();
    createUserMock.mockReset();
    createReservaMock.mockReset();
});

afterEach(() => {
    consoleSpies.forEach((spy) => spy.mockRestore());
});

describe('POST /api/auth/login — no expone credenciales en logs', () => {
    test('login válido: ni la contraseña ni el email aparecen en consola', async () => {
        loginMock.mockResolvedValue({ user: { id: 1 }, credencial: 'credencial-nueva-de-prueba' });

        const res = await request(app)
            .post('/api/auth/login')
            .set(CSRF)
            .send({ email: LOGIN_EMAIL, password: SECRET_PASSWORD });

        expect(res.status).toBe(200);
        expect(loginMock).toHaveBeenCalledWith({ email: LOGIN_EMAIL, password: SECRET_PASSWORD }, expect.anything());
        const output = consoleOutput();
        expect(output).not.toContain(SECRET_PASSWORD);
        expect(output).not.toContain(LOGIN_EMAIL);
        expect(output).not.toContain('credencial-nueva-de-prueba');
    });

    test('login inválido (Zod): 400 con el contrato actual y sin la contraseña en consola ni respuesta', async () => {
        const res = await request(app)
            .post('/api/auth/login')
            .set(CSRF)
            .send({ email: 'no-es-un-email', password: SECRET_PASSWORD });

        expect(res.status).toBe(400);
        expect(res.body).toEqual({
            success: false,
            code: 'VALIDATION_ERROR',
            message: 'Datos inválidos',
            errors: [{ field: 'email', message: expect.any(String) }],
        });
        expect(JSON.stringify(res.body)).not.toContain(SECRET_PASSWORD);
        expect(consoleOutput()).not.toContain(SECRET_PASSWORD);
        expect(loginMock).not.toHaveBeenCalled();
    });
});

describe('POST /api/usuarios — alta sin contraseña en logs', () => {
    test('el service recibe el body parseado (username recortado)', async () => {
        createUserMock.mockResolvedValue({ id: 10 });

        const res = await request(app)
            .post('/api/usuarios')
            .set(authHeader('ADMINISTRADOR'))
            .send({
                username: '  nuevo.usuario  ',
                rol: 'GESTOR',
                email: 'nuevo@example.com',
            });

        expect(res.status).toBe(201);
        expect(createUserMock).toHaveBeenCalledWith({
            username: 'nuevo.usuario',
            rol: 'GESTOR',
            email: 'nuevo@example.com',
        }, expect.objectContaining({ role: 'ADMINISTRADOR' }));
    });

    test('la contraseña de un cliente del contrato anterior se rechaza y no aparece en consola ni en la respuesta', async () => {
        const res = await request(app).post('/api/usuarios').set(authHeader('ADMINISTRADOR'))
            .send({ username: 'nuevo', password: SECRET_PASSWORD, rol: 'GESTOR', email: 'nuevo@example.com' });
        expect(res.status).toBe(400);
        expect(createUserMock).not.toHaveBeenCalled();
        expect(consoleOutput()).not.toContain(SECRET_PASSWORD);
        expect(res.text).not.toContain(SECRET_PASSWORD);
    });
});

describe('validate() — conserva el parsing de Zod', () => {
    test('reemplaza req.body por el valor parseado y llama a next sin error', async () => {
        const middleware = validate(z.object({ nombre: z.string().trim() }));
        const req = { body: { nombre: '  Ana  ', extra: 'descartado' } } as unknown as Request;
        const next = jest.fn() as NextFunction;

        await middleware(req, {} as Response, next);

        expect(req.body).toEqual({ nombre: 'Ana' });
        expect(next).toHaveBeenCalledWith();
    });
});

describe('authenticate — rechazo sin la credencial en logs', () => {
    test('sesión inválida: 401 y nada en consola', async () => {
        const headers = sessionHeader(999);

        const res = await request(app).get('/api/usuarios').set(headers);

        expect(res.status).toBe(401);
        expect(res.body).toMatchObject({ success: false, code: 'UNAUTHORIZED' });
        expect(consoleOutput()).toBe('');
    });

    test('un error inesperado que arrastra la cookie o un hash se redacta', async () => {
        const credencial = 'z'.repeat(43);
        createUserMock.mockRejectedValue(new Error(`falló con Cookie: __session=${credencial}; hash $argon2id$v=19$m=19456,t=2,p=1$c2Fs$aGFzaA`));

        const res = await request(app).post('/api/usuarios').set(authHeader('ADMINISTRADOR'))
            .send({ username: 'nuevo', rol: 'GESTOR', email: 'nuevo@example.com' });

        expect(res.status).toBe(500);
        for (const texto of [consoleOutput(), JSON.stringify(res.body)]) {
            expect(texto).not.toContain(credencial);
            expect(texto).not.toContain('aGFzaA');
        }
    });
});

describe('createReservaController — delega el error sin loguearlo', () => {
    test('un error de negocio llega intacto a next y no se escribe en consola', async () => {
        const businessError = Object.assign(new Error('El lote no está disponible'), { statusCode: 409 });
        createReservaMock.mockRejectedValue(businessError);
        const next = jest.fn();

        await createReservaController(
            { body: { loteId: 1 }, user: { id: 1, role: 'ADMINISTRADOR' } } as unknown as Request,
            {} as Response,
            next,
        );

        expect(next).toHaveBeenCalledWith(businessError);
        expect(consoleOutput()).toBe('');
    });
});
