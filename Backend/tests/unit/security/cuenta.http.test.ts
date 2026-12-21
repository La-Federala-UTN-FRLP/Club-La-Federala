// Contrato HTTP y seguridad de la cuenta propia (app real, services mockeados). El efecto en PostgreSQL y la
// concurrencia están en tests/integration/cuenta.int.test.ts y cuenta.concurrencia.int.test.ts.
jest.mock('../../../src/services/cuenta.service', () => ({ actualizarPerfil: jest.fn(), cambiarPassword: jest.fn() }));
jest.mock('../../../src/services/auth.service', () => ({ login: jest.fn(), obtenerUsuarioAutenticado: jest.fn() }));

import request from 'supertest';
import app from '../../../src/app';
import { actualizarPerfil, cambiarPassword } from '../../../src/services/cuenta.service';
import { login } from '../../../src/services/auth.service';
import { cambioPasswordLimits, LOGIN_FALLOS_POR_CUENTA, loginLimits } from '../../../src/utils/loginLimits';
import { authHeader, CSRF, useTestWebEnv } from '../../support/http';

useTestWebEnv();

const perfil = jest.mocked(actualizarPerfil);
const cambiar = jest.mocked(cambiarPassword);
const ROLES = ['ADMINISTRADOR', 'GESTOR', 'INMOBILIARIA', 'TECNICO'] as const;
const ACTUAL = 'clave-actual-secreta';
const NUEVA = 'una frase nueva y secreta';
const BODY = { passwordActual: ACTUAL, passwordNueva: NUEVA };
const USUARIO = { id: 7, username: 'Ana', email: 'ana@mail.com', role: 'TECNICO', createdAt: new Date('2026-01-01T00:00:00Z'), inmobiliariaId: null, inmobiliariaNombre: null };

let salida: jest.SpyInstance[];
beforeEach(() => {
    perfil.mockReset();
    cambiar.mockReset();
    cambioPasswordLimits.reset();
    loginLimits.reset();
    salida = (['log', 'warn', 'error'] as const).map((x) => jest.spyOn(console, x).mockImplementation(() => undefined));
});
afterEach(() => salida.forEach((s) => s.mockRestore()));
const logs = () => JSON.stringify(salida.flatMap((s) => s.mock.calls));

/** La credencial que lleva la cookie de esas cabeceras. */
const credencialDe = (headers: Record<string, string>) => headers.Cookie.slice('__session='.length);
const conRol = (role: (typeof ROLES)[number], sub = 7) => authHeader(role, role === 'INMOBILIARIA' ? 5 : undefined, sub);
const patchPerfil = (headers: Record<string, string>, body: object) => request(app).patch('/api/cuenta/perfil').set(headers).send(body);
const postPassword = (headers: Record<string, string>, body: object = BODY) => request(app).post('/api/cuenta/password').set(headers).send(body);

describe('PATCH /api/cuenta/perfil', () => {
    test.each(ROLES)('%s cambia su propio nombre y recibe la identidad de /auth/me', async (role) => {
        perfil.mockResolvedValue({ ...USUARIO, role } as never);
        const res = await patchPerfil(conRol(role), { username: '  Ana Gómez ' });
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ success: true, data: { user: { ...USUARIO, role, createdAt: USUARIO.createdAt.toISOString() } } });
        // La cuenta sale de la sesión; el nombre llega recortado.
        expect(perfil.mock.calls).toEqual([[7, { username: 'Ana Gómez' }]]);
        expect(res.headers['set-cookie']).toBeUndefined();
    });

    test.each([{ email: 'otro@mail.com' }, { rol: 'ADMINISTRADOR' }, { inmobiliariaId: 3 }, { estado: 'INACTIVO' }, { id: 99 }])(
        'un campo que no es el nombre responde 400 y no cambia nada: %o', async (extra) => {
            const res = await patchPerfil(conRol('GESTOR'), { username: 'Ana', ...extra });
            expect(res.status).toBe(400);
            expect(res.body).toMatchObject({ code: 'VALIDATION_ERROR', errors: [{ field: '', message: 'Solo se puede enviar username' }] });
            expect(perfil).not.toHaveBeenCalled();
        },
    );

    test('sin sesión responde 401; sin cabeceras CSRF, 403', async () => {
        expect((await request(app).patch('/api/cuenta/perfil').set(CSRF).send({ username: 'Ana' })).status).toBe(401);
        const sinCsrf = await request(app).patch('/api/cuenta/perfil').set({ Cookie: conRol('TECNICO').Cookie }).send({ username: 'Ana' });
        expect(sinCsrf.status).toBe(403);
        expect(perfil).not.toHaveBeenCalled();
    });

    test('si la cuenta ya no existe responde 401', async () => {
        perfil.mockResolvedValue(null);
        expect((await patchPerfil(conRol('TECNICO'), { username: 'Ana' })).status).toBe(401);
    });
});

describe('POST /api/cuenta/password', () => {
    test.each(ROLES)('%s cambia su contraseña: la cookie se borra y la respuesta no trae credenciales', async (role) => {
        cambiar.mockResolvedValue('CAMBIADA');
        const headers = conRol(role, 8);
        const res = await postPassword(headers);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ success: true, message: expect.any(String) });
        expect(res.headers['set-cookie']?.[0]).toMatch(/^__session=;.*Expires=Thu, 01 Jan 1970/);
        // La cuenta y la credencial salen de la cookie de la sesión.
        expect(cambiar.mock.calls).toEqual([[8, credencialDe(headers), BODY]]);
        expect(logs()).not.toMatch(new RegExp(`${ACTUAL}|${NUEVA}|${credencialDe(headers)}`));
    });

    test('contraseña actual incorrecta: 400 propio, no 401, y la cookie no se toca', async () => {
        cambiar.mockResolvedValue('PASSWORD_ACTUAL_INCORRECTA');
        const res = await postPassword(conRol('INMOBILIARIA'));
        expect(res.status).toBe(400);
        expect(res.body).toEqual({ success: false, code: 'PASSWORD_ACTUAL_INCORRECTA', message: 'La contraseña actual no es correcta.' });
        expect(res.headers['set-cookie']).toBeUndefined();
        expect(logs()).toContain('contraseña actual incorrecta');
        expect(logs()).not.toContain(ACTUAL);
    });

    test('sesión cerrada durante el pedido: 401 de sesión; contraseña cambiada en el medio: 409', async () => {
        cambiar.mockResolvedValueOnce('SESION_INVALIDA').mockResolvedValueOnce('CONFLICTO');
        const invalida = await postPassword(conRol('TECNICO'));
        expect(invalida.status).toBe(401);
        expect(invalida.body.code).toBe('UNAUTHORIZED');
        const conflicto = await postPassword(conRol('TECNICO'));
        expect(conflicto.status).toBe(409);
        expect(conflicto.body.code).toBe('CONFLICT');
        expect(conflicto.headers['set-cookie']).toBeUndefined();
    });

    test('la política y la nueva idéntica a la actual se rechazan sin llegar al service', async () => {
        const corta = await postPassword(conRol('TECNICO'), { passwordActual: ACTUAL, passwordNueva: 'corta' });
        const igual = await postPassword(conRol('TECNICO'), { passwordActual: NUEVA, passwordNueva: NUEVA });
        const extra = await postPassword(conRol('TECNICO'), { ...BODY, userId: 1 });
        expect([corta.status, igual.status, extra.status]).toEqual([400, 400, 400]);
        expect(igual.body.errors).toEqual([{ field: 'passwordNueva', message: 'La contraseña nueva tiene que ser distinta de la actual' }]);
        expect(cambiar).not.toHaveBeenCalled();
    });

    test('sin sesión responde 401; sin cabeceras CSRF, 403', async () => {
        expect((await request(app).post('/api/cuenta/password').set(CSRF).send(BODY)).status).toBe(401);
        expect((await request(app).post('/api/cuenta/password').set({ Cookie: conRol('TECNICO').Cookie }).send(BODY)).status).toBe(403);
        expect(cambiar).not.toHaveBeenCalled();
    });

    describe('límite de intentos', () => {
        test(`${LOGIN_FALLOS_POR_CUENTA} contraseñas actuales incorrectas bloquean esa cuenta; otra cuenta y el login siguen`, async () => {
            cambiar.mockResolvedValue('PASSWORD_ACTUAL_INCORRECTA');
            for (let i = 0; i < LOGIN_FALLOS_POR_CUENTA; i++) expect((await postPassword(conRol('TECNICO', 21))).status).toBe(400);

            const bloqueada = await postPassword(conRol('TECNICO', 21));
            expect(bloqueada.status).toBe(429);
            expect(Number(bloqueada.headers['retry-after'])).toBeGreaterThan(0);
            expect(bloqueada.body).toEqual({ success: false, code: 'TOO_MANY_REQUESTS', message: expect.any(String) });
            expect(cambiar).toHaveBeenCalledTimes(LOGIN_FALLOS_POR_CUENTA);

            expect((await postPassword(conRol('TECNICO', 22))).status).toBe(400);
            jest.mocked(login).mockResolvedValue({ user: USUARIO, credencial: 'C'.repeat(43) } as never);
            expect((await request(app).post('/api/auth/login').set(CSRF).send({ email: 'ana@mail.com', password: ACTUAL })).status).toBe(200);
        });

        test('solo cuenta la contraseña incorrecta: un 401, un 409 o un error no consumen el cupo, y un cambio correcto lo vacía', async () => {
            cambiar.mockResolvedValue('PASSWORD_ACTUAL_INCORRECTA');
            for (let i = 0; i < LOGIN_FALLOS_POR_CUENTA - 1; i++) await postPassword(conRol('TECNICO', 23));
            cambiar.mockResolvedValueOnce('SESION_INVALIDA').mockResolvedValueOnce('CONFLICTO').mockRejectedValueOnce(new Error('db caída'));
            expect((await postPassword(conRol('TECNICO', 23))).status).toBe(401);
            expect((await postPassword(conRol('TECNICO', 23))).status).toBe(409);
            expect((await postPassword(conRol('TECNICO', 23))).status).toBe(500);
            cambiar.mockResolvedValueOnce('CAMBIADA');
            expect((await postPassword(conRol('TECNICO', 23))).status).toBe(200);
            for (let i = 0; i < LOGIN_FALLOS_POR_CUENTA; i++) expect((await postPassword(conRol('TECNICO', 23))).status).toBe(400);
        });

        test('sin capacidad para Argon2id: 429 con Retry-After, sin consumir el cupo', async () => {
            cambiar.mockRejectedValue(Object.assign(new Error('Hay demasiadas solicitudes en curso.'), { statusCode: 429 }));
            const res = await postPassword(conRol('TECNICO', 24));
            expect(res.status).toBe(429);
            expect(res.headers['retry-after']).toBe('5');
            cambiar.mockResolvedValue('PASSWORD_ACTUAL_INCORRECTA');
            for (let i = 0; i < LOGIN_FALLOS_POR_CUENTA; i++) expect((await postPassword(conRol('TECNICO', 24))).status).toBe(400);
        });
    });
});
