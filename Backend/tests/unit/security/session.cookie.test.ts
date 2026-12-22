// Cookie de sesión en las respuestas reales: atributos, lectura y qué se manda a validar.
jest.mock('../../../src/services/auth.service', () => ({ login: jest.fn(), obtenerUsuarioAutenticado: jest.fn() }));
jest.mock('../../../src/services/lote.service', () => ({ getAllLotes: jest.fn() }));

import request from 'supertest';
import app from '../../../src/app';
import { initWebEnv } from '../../../src/config/env';
import { login, obtenerUsuarioAutenticado } from '../../../src/services/auth.service';
import { getAllLotes } from '../../../src/services/lote.service';
import * as sesionService from '../../../src/services/sesion.service';
import { authHeader, CSRF, useTestWebEnv } from '../../support/http';

useTestWebEnv();

const CREDENCIAL = 'c'.repeat(43);
const BASE = {
    NODE_ENV: 'test',
    DATABASE_URL: 'postgresql://user:pass@localhost:5432/federala',
    SUPABASE_URL: 'https://example.supabase.co',
    SUPABASE_SERVICE_KEY: 'unit-test-service-key',
};
const entrar = () => request(app).post('/api/auth/login').set(CSRF).send({ email: 'a@mail.com', password: 'clave-1234' });

beforeEach(() => {
    (login as jest.Mock).mockResolvedValue({ user: { id: 1, role: 'GESTOR' }, credencial: CREDENCIAL });
    (getAllLotes as jest.Mock).mockResolvedValue({ lotes: [], total: 0 });
});

describe('login', () => {
    test('una sola cookie __session con sus atributos, y la credencial fuera del cuerpo', async () => {
        const res = await entrar();
        expect(res.status).toBe(200);
        const cookies = res.headers['set-cookie'] as unknown as string[];
        expect(cookies).toHaveLength(1);
        const [valor, ...atributos] = cookies[0].split('; ');
        expect(valor).toBe(`__session=${CREDENCIAL}`);
        expect(atributos.filter((a) => !a.startsWith('Expires=')).sort()).toEqual(
            ['HttpOnly', 'Max-Age=43200', 'Path=/api', 'SameSite=Lax', 'Secure'],
        );
        expect(res.body).toEqual({ success: true, data: { user: { id: 1, role: 'GESTOR' } } });
        expect(res.headers['cache-control']).toBe('no-store');
        expect(res.headers.vary).toMatch(/Cookie/);
    });

    test('Secure solo se quita con la opción local explícita', async () => {
        initWebEnv({ ...BASE, SESSION_COOKIE_INSECURE_LOCAL: 'true' });
        expect((await entrar()).headers['set-cookie'][0]).not.toMatch(/Secure/);
        initWebEnv(BASE);
        expect((await entrar()).headers['set-cookie'][0]).toMatch(/Secure/);
    });

    test('pasa al servicio la credencial que el navegador ya tenía', async () => {
        await entrar().set('Cookie', `otra=1; __session=${'v'.repeat(43)}`);
        expect((login as jest.Mock).mock.lastCall[1].credencialAnterior).toBe('v'.repeat(43));
    });

    test('pasa al servicio la etiqueta del dispositivo, nunca el User-Agent (D4.3C)', async () => {
        const ua = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
        await entrar().set('User-Agent', ua);
        const opciones = (login as jest.Mock).mock.lastCall[1];
        expect(opciones.dispositivo).toBe('Chrome · Windows');
        expect(JSON.stringify(opciones)).not.toMatch(/Mozilla|131\.0|Win64/);

        await entrar().set('User-Agent', 'curl/8.4.0');
        expect((login as jest.Mock).mock.lastCall[1].dispositivo).toBeNull();
    });
});

describe('logout', () => {
    test('revoca, borra la cookie con los mismos atributos y responde 204', async () => {
        const revocar = jest.spyOn(sesionService, 'revocarSesion').mockResolvedValue();
        const res = await request(app).post('/api/auth/logout').set({ Cookie: `__session=${CREDENCIAL}`, ...CSRF });
        expect(res.status).toBe(204);
        expect(revocar).toHaveBeenCalledWith(CREDENCIAL);
        expect(res.headers['set-cookie'][0]).toMatch(/^__session=; Path=\/api; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax$/);
        revocar.mockRestore();
    });

    test('sin sesión también responde 204', async () => {
        expect((await request(app).post('/api/auth/logout').set(CSRF)).status).toBe(204);
    });

    test('si la base falla responde 500 y conserva la cookie, para poder reintentar', async () => {
        const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const revocar = jest.spyOn(sesionService, 'revocarSesion').mockRejectedValue(new Error('db caída'));
        const res = await request(app).post('/api/auth/logout').set({ Cookie: `__session=${CREDENCIAL}`, ...CSRF });
        expect(res.status).toBe(500);
        expect(res.headers['set-cookie']).toBeUndefined();
        revocar.mockRestore();
        error.mockRestore();
    });
});

describe('lectura de la cookie', () => {
    test('__session repetida se trata como ausente', async () => {
        const { Cookie } = authHeader('ADMINISTRADOR');
        const res = await request(app).get('/api/lotes').set('Cookie', `${Cookie}; ${Cookie}`);
        expect(res.status).toBe(401);
        expect(sesionService.validarSesion).not.toHaveBeenCalled();
    });

    test.each(['', '__session=', '__sessionX=abc', 'x__session=abc'])('Cookie %j → 401 sin validar', async (cookie) => {
        const res = await request(app).get('/api/lotes').set('Cookie', cookie);
        expect(res.status).toBe(401);
        expect(sesionService.validarSesion).not.toHaveBeenCalled();
    });
});

// Qué requests cuentan como actividad del usuario.
describe('actividad', () => {
    const renovo = () => (sesionService.validarSesion as jest.Mock).mock.lastCall[1].renovarActividad;

    test('una ruta de negocio renueva, salvo que el frontend la marque como automática', async () => {
        const headers = authHeader('ADMINISTRADOR');
        await request(app).get('/api/lotes').set(headers);
        expect(renovo()).toBe(true);
        await request(app).get('/api/lotes').set({ ...headers, 'X-Session-Activity': 'passive' });
        expect(renovo()).toBe(false);
    });

    test.each(['ADMINISTRADOR', 'GESTOR', 'TECNICO', 'INMOBILIARIA'])('GET /auth/me responde a %s y nunca renueva', async (rol) => {
        (obtenerUsuarioAutenticado as jest.Mock).mockResolvedValue({ id: 1, role: rol });
        const res = await request(app).get('/api/auth/me').set(authHeader(rol, rol === 'INMOBILIARIA' ? 5 : undefined));
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ success: true, data: { user: { id: 1, role: rol } } });
        expect(renovo()).toBe(false);
    });
});
