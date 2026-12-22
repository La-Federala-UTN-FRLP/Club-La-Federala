// Contrato HTTP y seguridad de los enlaces de acceso (app real, services mockeados). El ciclo completo
// contra PostgreSQL está en tests/integration/enlaces.int.test.ts; CSRF, en csrf.test.ts.
jest.mock('../../../src/services/enlaceAcceso.service', () => ({ consumirEnlace: jest.fn(), eliminarEnlacesAntiguos: jest.fn() }));
jest.mock('../../../src/services/usuario.service', () => ({ emitirEnlace: jest.fn(), revocarEnlaces: jest.fn() }));
jest.mock('../../../src/services/auth.service', () => ({ login: jest.fn() }));

import request from 'supertest';
import { ENLACE_DEMASIADAS_SOLICITUDES, ENLACE_RECHAZOS_GENERAL, ENLACE_RECHAZOS_POR_ORIGEN } from '../../../src/middlewares/enlaceRateLimit.middleware';
import { authHeader, CSRF, INVALID_PATH_IDS, useTestWebEnv } from '../../support/http';

useTestWebEnv();

const TOKEN = 'T'.repeat(43);
const CLAVE = 'clave-nueva-1';
const INVALIDO = { success: false, code: 'ENLACE_INVALIDO', message: 'El enlace no es válido o ya no está disponible. Pedí uno nuevo a la administración.' };

// Los contadores viven en el módulo: cada test carga la app de nuevo.
function cargar() {
    let m!: { app: any; consumirEnlace: jest.Mock; emitirEnlace: jest.Mock; revocarEnlaces: jest.Mock; login: jest.Mock };
    jest.isolateModules(() => {
        const env = require('../../../src/config/env');
        env.initWebEnv({ NODE_ENV: 'test', DATABASE_URL: 'postgresql://user:pass@localhost:5432/federala', SUPABASE_URL: 'https://example.supabase.co', SUPABASE_SERVICE_KEY: 'unit-test-service-key' });
        const { validarSesion } = { validarSesion: jest.spyOn(require('../../../src/services/sesion.service'), 'validarSesion') };
        validarSesion.mockResolvedValue({ id: 1, email: 'admin@mail.com', role: 'ADMINISTRADOR', inmobiliariaId: null } as never);
        m = {
            app: require('../../../src/app').default,
            ...require('../../../src/services/enlaceAcceso.service'),
            ...require('../../../src/services/usuario.service'),
            ...require('../../../src/services/auth.service'),
        };
    });
    return m;
}

let m: ReturnType<typeof cargar>;
let salida: jest.SpyInstance[];
beforeEach(() => {
    m = cargar();
    salida = (['log', 'warn', 'error'] as const).map((x) => jest.spyOn(console, x).mockImplementation(() => undefined));
});
afterEach(() => salida.forEach((s) => s.mockRestore()));
const logs = () => JSON.stringify(salida.flatMap((s) => s.mock.calls));

const flush = () => new Promise((resolve) => setImmediate(resolve));
async function usar(ruta: 'activar' | 'recuperar', body: object = { token: TOKEN, password: CLAVE }, headers: Record<string, string> = {}) {
    const res = await request(m.app).post(`/api/auth/${ruta}`).set({ ...CSRF, ...headers }).send(body);
    await flush();
    return res;
}

describe.each([['activar', 'ACTIVACION'], ['recuperar', 'RECUPERACION']] as const)('POST /api/auth/%s', (ruta, tipo) => {
    test('usa el enlace de su tipo; no responde datos de la cuenta, no inicia sesión y no se guarda en caché', async () => {
        m.consumirEnlace.mockResolvedValue(true);
        const res = await usar(ruta);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ success: true, message: expect.any(String) });
        expect(res.headers['cache-control']).toBe('no-store');
        expect(res.headers['set-cookie']).toBeUndefined();
        expect(m.consumirEnlace.mock.calls).toEqual([[tipo, TOKEN, CLAVE]]);
    });

    test('la contraseña llega exacta al service', async () => {
        m.consumirEnlace.mockResolvedValue(true);
        const exacta = '  Cláve  larga ';
        await usar(ruta, { token: TOKEN, password: exacta });
        expect(m.consumirEnlace.mock.calls[0][2] === exacta).toBe(true);
    });

    test('un enlace que no sirve → 400 ENLACE_INVALIDO', async () => {
        m.consumirEnlace.mockResolvedValue(false);
        const res = await usar(ruta);
        expect([res.status, res.body]).toEqual([400, INVALIDO]);
        expect(res.headers['cache-control']).toBe('no-store');
    });

    test.each<[string, object]>([
        ['sin token', { password: CLAVE }],
        ['token que no es texto', { token: { not: '' }, password: CLAVE }],
        ['sin contraseña', { token: TOKEN }],
        ['contraseña corta', { token: TOKEN, password: '12345' }],
        ['contraseña larga', { token: TOKEN, password: 'x'.repeat(129) }],
    ])('%s → 400 sin llegar al service ni repetir lo recibido', async (_caso, body) => {
        const res = await usar(ruta, body);
        expect([res.status, res.body.code]).toEqual([400, 'VALIDATION_ERROR']);
        expect(m.consumirEnlace).not.toHaveBeenCalled();
        expect(res.text).not.toMatch(/TTTT|clave-nueva|xxxx/);
    });

    test('el token en la URL no se lee', async () => {
        const res = await request(m.app).post(`/api/auth/${ruta}?token=${TOKEN}`).set(CSRF).send({ password: CLAVE });
        expect(res.status).toBe(400);
        expect(m.consumirEnlace).not.toHaveBeenCalled();
        expect((await request(m.app).get(`/api/auth/${ruta}?token=${TOKEN}`)).status).toBe(404);
        expect(logs()).not.toContain(TOKEN);
    });

    test('sin capacidad de Argon2id → 429 con Retry-After', async () => {
        m.consumirEnlace.mockRejectedValue(Object.assign(new Error('ocupado'), { statusCode: 429 }));
        const res = await usar(ruta);
        expect([res.status, res.body.code, res.headers['retry-after']]).toEqual([429, 'TOO_MANY_REQUESTS', '5']);
        expect(logs()).toContain(`429 POST /api/auth/${ruta}`);
        // No promete que el enlace siga sirviendo: puede vencer mientras se espera.
        expect(res.body.message).toBe(ENLACE_DEMASIADAS_SOLICITUDES);
        expect(res.body.message).not.toMatch(/mismo enlace/);
    });

    test('un error interno no expone ni registra la credencial ni la contraseña', async () => {
        m.consumirEnlace.mockRejectedValue(new Error(`falló /${ruta}#token=${TOKEN}`));
        const res = await usar(ruta);
        expect([res.status, res.body]).toEqual([500, { success: false, code: 'INTERNAL_ERROR', message: 'Error interno.' }]);
        expect(logs()).toContain('#token=***');
        expect(logs()).not.toContain(TOKEN);
        expect(logs()).not.toContain(CLAVE);
    });
});

describe('límite de intentos', () => {
    const { K_SERVICE, RENDER } = process.env;
    const restaurar = (k: string, v?: string) => { if (v === undefined) delete process.env[k]; else process.env[k] = v; };
    afterEach(() => { restaurar('K_SERVICE', K_SERVICE); restaurar('RENDER', RENDER); });
    // Agotar el general son cientos de pedidos HTTP.
    const AGOTAR_TIMEOUT_MS = 60_000;
    const agotar = async (n: number, headers = {}) => {
        for (let i = 0; i < n; i++) expect((await usar(i % 2 ? 'activar' : 'recuperar', undefined, headers)).status).toBe(400);
    };

    test('general: las dos rutas comparten el contador, el 429 no llega al service y el login sigue funcionando', async () => {
        process.env.K_SERVICE = 'federala-api'; // Cloud Run: el origen no identifica a un cliente
        m.consumirEnlace.mockResolvedValue(false);
        await agotar(ENLACE_RECHAZOS_GENERAL);
        m.consumirEnlace.mockClear().mockResolvedValue(true);

        for (const ruta of ['activar', 'recuperar'] as const) {
            const res = await usar(ruta);
            expect([res.status, res.body.code, res.body.message]).toEqual([429, 'TOO_MANY_REQUESTS', ENLACE_DEMASIADAS_SOLICITUDES]);
            expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
        }
        expect(m.consumirEnlace).not.toHaveBeenCalled();
        expect(logs()).toContain('"motivo\\":\\"general');
        expect(logs()).not.toContain(TOKEN);

        m.login.mockResolvedValue({ user: { id: 1 }, credencial: 'c' });
        const login = await request(m.app).post('/api/auth/login').set(CSRF).send({ email: 'a@mail.com', password: CLAVE });
        expect(login.status).toBe(200);
    }, AGOTAR_TIMEOUT_MS);

    test('por origen, si es confiable: agotarlo no afecta a otro cliente', async () => {
        delete process.env.K_SERVICE;
        process.env.RENDER = 'true';
        m.consumirEnlace.mockResolvedValue(false);
        const a = { 'CF-Connecting-IP': '203.0.113.10' };
        await agotar(ENLACE_RECHAZOS_POR_ORIGEN, a);
        expect((await usar('activar', undefined, a)).status).toBe(429);
        expect((await usar('activar', undefined, { 'CF-Connecting-IP': '198.51.100.7' })).status).toBe(400);
        expect(logs()).toContain('"motivo\\":\\"origen');
        expect(logs()).not.toContain('203.0.113.10');
    });

    test('los usos correctos y los errores que no son del enlace no consumen el cupo', async () => {
        process.env.K_SERVICE = 'federala-api';
        m.consumirEnlace.mockResolvedValue(true);
        for (let i = 0; i < ENLACE_RECHAZOS_GENERAL; i++) await usar('activar');
        m.consumirEnlace.mockRejectedValue(Object.assign(new Error('ocupado'), { statusCode: 429 }));
        for (let i = 0; i < ENLACE_RECHAZOS_GENERAL; i++) await usar('activar');
        m.consumirEnlace.mockResolvedValue(false);
        expect((await usar('activar')).status).toBe(400);
    }, AGOTAR_TIMEOUT_MS);

    test('general: una contraseña fuera de la política o un token sin forma de credencial no consumen el cupo de todos', async () => {
        process.env.K_SERVICE = 'federala-api';
        m.consumirEnlace.mockResolvedValue(false);
        for (let i = 0; i < ENLACE_RECHAZOS_GENERAL; i++) {
            const res = i % 2
                ? await usar('recuperar', { token: TOKEN, password: '12345' })
                : await usar('recuperar', { token: 'x', password: CLAVE });
            expect([res.status, res.body.code]).toEqual([400, i % 2 ? 'VALIDATION_ERROR' : 'ENLACE_INVALIDO']);
        }
        m.consumirEnlace.mockClear().mockResolvedValue(true);
        expect((await usar('recuperar')).status).toBe(200);
        expect(m.consumirEnlace).toHaveBeenCalledTimes(1);
        expect(logs()).not.toContain('"motivo\\":\\"general');
    }, AGOTAR_TIMEOUT_MS);
});

describe('administración de enlaces', () => {
    const yo = authHeader('ADMINISTRADOR', undefined, 1);

    test.each([['activacion', 'ACTIVACION'], ['recuperacion', 'RECUPERACION']])('emitir %s → 201 con el token y sin armar una URL', async (ruta, tipo) => {
        const expiresAt = new Date('2026-12-20T10:00:00.000Z');
        m.emitirEnlace.mockResolvedValue({ token: TOKEN, tipo, expiresAt });
        const res = await request(m.app).post(`/api/usuarios/7/enlaces/${ruta}`).set({ ...yo, Host: 'atacante.example' });
        expect(res.status).toBe(201);
        expect(res.body).toEqual({ success: true, message: expect.any(String), data: { token: TOKEN, tipo, expiresAt: expiresAt.toISOString() } });
        expect(res.text).not.toMatch(/https?:|atacante/);
        expect(res.headers['cache-control']).toBe('no-store');
        expect(res.headers.location).toBeUndefined();
        expect(m.emitirEnlace).toHaveBeenCalledWith(7, tipo, expect.objectContaining({ id: 1 }));
        expect(logs()).not.toContain(TOKEN);
    });

    test('revocar → 200 con la cantidad', async () => {
        m.revocarEnlaces.mockResolvedValue(1);
        const res = await request(m.app).patch('/api/usuarios/7/enlaces/revocar').set(yo);
        expect([res.status, res.body.data]).toEqual([200, { revocados: 1 }]);
    });

    test('id inválido → 400 sin llegar al service', async () => {
        for (const id of INVALID_PATH_IDS) {
            expect((await request(m.app).post(`/api/usuarios/${encodeURIComponent(id)}/enlaces/activacion`).set(yo)).status).toBe(400);
        }
        expect(m.emitirEnlace).not.toHaveBeenCalled();
    });
});
