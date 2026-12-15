// Límite por origen de POST /api/auth/login (app real, login mockeado).
//
// Política: 50 intentos fallidos por cliente cada 15 minutos; el siguiente recibe 429. Los logins exitosos
// no consumen cupo. Cada test usa su propio cliente (IP) y cada intento su propio email, para no chocar
// con el límite por cuenta: ese y el general están en login.limites.test.ts.
jest.mock('../../../src/services/auth.service', () => ({
    login: jest.fn(),
}));

jest.mock('../../../src/services/lote.service', () => ({
    getAllLotes: jest.fn(),
}));

import request from 'supertest';
import app from '../../../src/app';
import { login } from '../../../src/services/auth.service';
import { getAllLotes } from '../../../src/services/lote.service';
import { LOGIN_RATE_LIMIT_MAX_FAILED } from '../../../src/middlewares/loginRateLimit.middleware';
import { loginLimits } from '../../../src/utils/loginLimits';
import { authHeader, CSRF, useTestWebEnv } from '../../support/http';

const loginMock = login as jest.Mock;
const getAllLotesMock = getAllLotes as jest.Mock;

useTestWebEnv();

const LIMITE = LOGIN_RATE_LIMIT_MAX_FAILED;
const PASSWORD_OK = 'clave-correcta';
const RENDER_ORIGINAL = process.env.RENDER;
const MODE_ORIGINAL = process.env.LOGIN_CLIENT_IP_MODE;
let intento = 0;
let warn: jest.SpyInstance;

beforeEach(() => {
    loginLimits.reset();
    warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    // Login simulado: solo PASSWORD_OK es válida.
    loginMock.mockImplementation(async ({ password }: { password: string }) => {
        if (password === PASSWORD_OK) return { user: { id: 1 }, credencial: 'credencial' };
        throw Object.assign(new Error('Credenciales inválidas'), { statusCode: 401 });
    });
    getAllLotesMock.mockResolvedValue({ lotes: [], total: 0 });
});

afterEach(() => {
    warn.mockRestore();
    delete process.env.K_SERVICE;
    if (MODE_ORIGINAL === undefined) delete process.env.LOGIN_CLIENT_IP_MODE;
    else process.env.LOGIN_CLIENT_IP_MODE = MODE_ORIGINAL;
    if (RENDER_ORIGINAL === undefined) delete process.env.RENDER;
    else process.env.RENDER = RENDER_ORIGINAL;
});

// skipSuccessfulRequests descuenta al terminar la respuesta: un tick extra deja asentado el contador.
const flush = () => new Promise((resolve) => setImmediate(resolve));

async function intentar(headers: Record<string, string>, password = 'incorrecta') {
    const res = await request(app).post('/api/auth/login').set({ ...headers, ...CSRF }).send({ email: `persona${++intento}@mail.com`, password });
    await flush();
    return res;
}

async function agotarCupo(headers: Record<string, string>) {
    for (let i = 0; i < LIMITE; i++) {
        const res = await intentar(headers);
        expect(res.status).toBe(401);
    }
}

describe('POST /api/auth/login en Render (cliente = CF-Connecting-IP)', () => {
    beforeEach(() => {
        process.env.RENDER = 'true';
    });

    test(`${LIMITE} intentos fallidos se procesan; el siguiente → 429 sin llegar al login`, async () => {
        const cliente = { 'CF-Connecting-IP': '203.0.113.10' };
        await agotarCupo(cliente);
        loginMock.mockClear();

        const res = await intentar(cliente);

        expect(res.status).toBe(429);
        expect(res.body).toEqual({
            success: false,
            code: 'TOO_MANY_REQUESTS',
            message: expect.any(String),
        });
        expect(loginMock).not.toHaveBeenCalled();
    });

    test('el bloqueo también alcanza a la password correcta (no hay bypass al acertar)', async () => {
        const cliente = { 'CF-Connecting-IP': '203.0.113.11' };
        await agotarCupo(cliente);
        expect((await intentar(cliente, PASSWORD_OK)).status).toBe(429);
    });

    test('headers estándar RateLimit, sin los legacy X-RateLimit-*', async () => {
        const res = await intentar({ 'CF-Connecting-IP': '203.0.113.12' });
        const nombres = Object.keys(res.headers);
        expect(nombres.some((h) => h === 'ratelimit' || h.startsWith('ratelimit-'))).toBe(true);
        expect(nombres.some((h) => h.startsWith('x-ratelimit'))).toBe(false);
    });

    test('los logins exitosos no consumen cupo', async () => {
        const cliente = { 'CF-Connecting-IP': '203.0.113.13' };
        for (let i = 0; i < LIMITE + 5; i++) {
            expect((await intentar(cliente, PASSWORD_OK)).status).toBe(200);
        }
        // El cupo de fallidos sigue entero.
        await agotarCupo(cliente);
        expect((await intentar(cliente)).status).toBe(429);
    });

    test('cliente A agota su cupo; cliente B sigue pudiendo intentar', async () => {
        const a = { 'CF-Connecting-IP': '203.0.113.14' };
        const b = { 'CF-Connecting-IP': '198.51.100.7' };
        await agotarCupo(a);

        expect((await intentar(a)).status).toBe(429);
        expect((await intentar(b)).status).toBe(401);
        expect((await intentar(b, PASSWORD_OK)).status).toBe(200);
    });

    test('rotar X-Forwarded-For no abre buckets nuevos: la key no sale de XFF', async () => {
        const cf = '203.0.113.15';
        for (let i = 0; i < LIMITE; i++) {
            expect((await intentar({ 'CF-Connecting-IP': cf, 'X-Forwarded-For': `10.0.0.${i}, 172.16.0.1` })).status).toBe(401);
        }
        expect((await intentar({ 'CF-Connecting-IP': cf, 'X-Forwarded-For': '192.0.2.99' })).status).toBe(429);
    });

    test('otra ruta de la API no queda afectada aunque el cliente esté bloqueado en login', async () => {
        const cliente = { 'CF-Connecting-IP': '203.0.113.16' };
        await agotarCupo(cliente);
        expect((await intentar(cliente)).status).toBe(429);

        const res = await request(app).get('/api/lotes').set({ ...cliente, ...authHeader('ADMINISTRADOR') });
        expect(res.status).toBe(200);
        expect(res.headers).not.toHaveProperty('ratelimit');
        expect(res.headers).not.toHaveProperty('ratelimit-policy');
    });
});

describe('POST /api/auth/login fuera de Render (cliente = req.ip)', () => {
    test('CF-Connecting-IP no se considera: rotarlo no evita el 429', async () => {
        delete process.env.RENDER;
        for (let i = 0; i < LIMITE; i++) {
            expect((await intentar({ 'CF-Connecting-IP': `198.51.100.${i + 1}` })).status).toBe(401);
        }
        expect((await intentar({ 'CF-Connecting-IP': '198.51.100.200' })).status).toBe(429);
    });
});

describe('origen que no identifica a un cliente', () => {
    // En Cloud Run, con el modo por defecto, la dirección del socket es la del proxy de Google.
    test('Cloud Run sin un modo verificado: los fallos de unos no bloquean a otros', async () => {
        delete process.env.RENDER;
        process.env.K_SERVICE = 'federala-api';
        for (let i = 0; i < LIMITE + 1; i++) {
            expect((await intentar({ 'X-Forwarded-For': '203.0.113.90' })).status).toBe(401);
        }
        expect((await intentar({}, PASSWORD_OK)).status).toBe(200);
    });
});

describe('log del 429', () => {
    beforeEach(() => {
        process.env.RENDER = 'true';
    });

    test('registra evento, ruta fija y motivo; nunca IP, email, password, cookie ni Authorization', async () => {
        const cliente = {
            'CF-Connecting-IP': '203.0.113.77',
            Authorization: 'Bearer token-que-no-debe-aparecer',
            Cookie: '__session=credencial-que-no-debe-aparecer',
        };
        await agotarCupo(cliente);
        expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('[RATE_LIMIT]'));

        const res = await intentar(cliente, 'password-secreta-123');

        expect(res.status).toBe(429);
        expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
        const lineas = warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('[RATE_LIMIT]'));
        expect(lineas).toHaveLength(1);
        expect(JSON.parse(lineas[0])).toMatchObject({ severity: 'WARNING', message: '[RATE_LIMIT] 429 POST /api/auth/login', motivo: 'origen' });
        const todo = JSON.stringify(warn.mock.calls);
        for (const sensible of ['203.0.113.77', '@mail.com', 'password-secreta-123', 'token-que-no-debe-aparecer', 'credencial-que-no-debe-aparecer']) {
            expect(todo).not.toContain(sensible);
        }
    });
});

describe('explicit experimental mode on the actual app, synthetic H1 only', () => {
    beforeEach(() => {
        delete process.env.RENDER;
        process.env.LOGIN_CLIENT_IP_MODE = 'cloud-run-direct';
    });

    test('candidate suffix limits login only; another client, health and protected API remain usable', async () => {
        const a = { 'X-Forwarded-For': '192.0.2.1, 203.0.113.210' };
        const b = { 'X-Forwarded-For': '203.0.113.211' };
        await agotarCupo(a);
        expect((await intentar({ 'X-Forwarded-For': 'different-prefix, 203.0.113.210' })).status).toBe(429);
        expect((await intentar(b, PASSWORD_OK)).status).toBe(200);
        expect((await request(app).get('/health').set(a)).status).toBe(200);
        const api = await request(app).get('/api/lotes').set({ ...a, ...authHeader('ADMINISTRADOR') });
        expect(api.status).toBe(200);
        expect(api.headers).not.toHaveProperty('ratelimit');
        expect(app.get('trust proxy')).toBe(false);
    });
});
