// Protección CSRF en la app real: toda escritura exige Origin autorizado y la cabecera propia.
jest.mock('../../../src/services/auth.service', () => ({ login: jest.fn(), obtenerUsuarioAutenticado: jest.fn() }));
jest.mock('../../../src/services/lote.service', () => ({ getAllLotes: jest.fn() }));

import request from 'supertest';
import app from '../../../src/app';
import { login } from '../../../src/services/auth.service';
import { getAllLotes } from '../../../src/services/lote.service';
import { authHeader, CSRF, useTestWebEnv } from '../../support/http';

useTestWebEnv();

const PROPIA = { 'X-CSRF-Protection': '1' };
const RECHAZO = { success: false, code: 'CSRF_REJECTED', message: 'La solicitud no proviene de un origen autorizado.' };
const original = { front: process.env.FRONTEND_URL, node: process.env.NODE_ENV };

afterEach(() => {
    if (original.front === undefined) delete process.env.FRONTEND_URL;
    else process.env.FRONTEND_URL = original.front;
    process.env.NODE_ENV = original.node;
});

const entrar = (headers: Record<string, string>) =>
    request(app).post('/api/auth/login').set(headers).send({ email: 'a@mail.com', password: 'clave-1234' });

test.each<[string, Record<string, string>]>([
    ['sin cabeceras', {}],
    ['sin Origin', PROPIA],
    ['sin la cabecera propia', { Origin: CSRF.Origin }],
    ['otro valor en la cabecera propia', { Origin: CSRF.Origin, 'X-CSRF-Protection': 'true' }],
    ['otro origen', { Origin: 'https://atacante.example', ...PROPIA }],
    ['origen null', { Origin: 'null', ...PROPIA }],
    ['el origen como subdominio de otro sitio', { Origin: 'http://localhost:5173.atacante.example', ...PROPIA }],
    ['otro puerto', { Origin: 'http://localhost:5174', ...PROPIA }],
    ['Referer en lugar de Origin', { Referer: 'http://localhost:5173/login', ...PROPIA }],
])('login %s → 403 sin verificar credenciales', async (_caso, headers) => {
    const res = await entrar(headers);
    expect(res.status).toBe(403);
    expect(res.body).toEqual(RECHAZO);
    expect(login).not.toHaveBeenCalled();
});

test.each([
    ['post', '/api/auth/logout'],
    ['post', '/api/auth/activar'],
    ['post', '/api/auth/recuperar'],
    ['post', '/api/usuarios/3/enlaces/activacion'],
    ['post', '/api/lotes'],
    ['put', '/api/usuarios/3'],
    ['patch', '/api/usuarios/3/desactivar'],
    ['delete', '/api/files/3'],
    ['post', '/API/auth/logout'],
    ['post', '/api/ruta-inexistente'],
] as const)('%s %s con sesión válida pero sin las cabeceras → 403', async (metodo, ruta) => {
    const { Cookie } = authHeader('ADMINISTRADOR');
    const res = await request(app)[metodo](ruta).set({ Cookie }).send({});
    expect(res.status).toBe(403);
    expect(res.body).toEqual(RECHAZO);
});

test('las lecturas no exigen las cabeceras', async () => {
    (getAllLotes as jest.Mock).mockResolvedValue({ lotes: [], total: 0 });
    const { Cookie } = authHeader('ADMINISTRADOR');
    expect((await request(app).get('/api/lotes').set({ Cookie })).status).toBe(200);
});

test('en producción solo vale FRONTEND_URL, no el origen local', async () => {
    (login as jest.Mock).mockResolvedValue({ user: { id: 1 }, credencial: 'c' });
    process.env.NODE_ENV = 'production';
    process.env.FRONTEND_URL = 'https://app.example.com';
    expect((await entrar({ Origin: 'http://localhost:5173', ...PROPIA })).status).toBe(403);
    expect((await entrar({ Origin: 'http://app.example.com', ...PROPIA })).status).toBe(403);
    expect((await entrar({ Origin: 'https://app.example.com', ...PROPIA })).status).toBe(200);
});
