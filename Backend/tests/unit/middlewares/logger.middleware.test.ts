// Request logger: una línea JSON por respuesta con severity, message, requestId, http y, si hay un header
// de traza válido y proyecto configurado, la correlación con Cloud Trace. Sin query string, parámetros
// de path, headers, cuerpos ni IP. En NODE_ENV=test el logger de la app no escribe.
import express, { NextFunction, Request, Response } from 'express';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import { createRequestLogger } from '../../../src/middlewares/logger.middleware';
import { handleError } from '../../../src/middlewares/error.middleware';
import { authenticate } from '../../../src/middlewares/auth.middleware';
import app from '../../../src/app';
import { useTestWebEnv } from '../../support/http';

useTestWebEnv();

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const TRACE_ID = '4bf92f3577b34da6a3ce929d0e0e4736';
const PROJECT = 'proyecto-de-prueba';

type Escritura = { line: string; severity: string };

function capturar() {
    const lineas: Escritura[] = [];
    const write = (line: string, severity: string) => lineas.push({ line, severity });
    const entradas = () => lineas.map((l) => JSON.parse(l.line));
    return { lineas, write, entradas };
}

function appConLogger(write: (line: string, severity: string) => void, projectId?: string) {
    let t = 1000;
    const a = express();
    // Reloj falso: cada lectura avanza 7 ms (inicio y fin del request).
    a.use(createRequestLogger({ enabled: true, write, now: () => (t += 7), projectId }));
    a.use(express.json());
    a.get('/api/personas', (_req, res) => res.status(200).json({ ok: true }));
    a.post('/api/personas', (_req, res) => res.status(201).json({ ok: true }));
    a.get('/api/personas/:id', (_req, res) => res.status(404).json({ ok: false }));
    a.get('/api/falla', (_req, res) => res.status(503).json({ ok: false }));
    a.get('/api/boom', (_req: Request, _res: Response, next: NextFunction) => next(new Error('fallo interno de prueba')));
    a.get('/api/protegida', authenticate, (_req, res) => res.sendStatus(200));
    a.use(handleError);
    return a;
}

describe('createRequestLogger: formato JSON', () => {
    test('una línea JSON con severity, message, requestId, método, plantilla, status y duración', async () => {
        const c = capturar();

        const res = await request(appConLogger(c.write)).get('/api/personas');

        expect(c.lineas).toHaveLength(1);
        const [entrada] = c.entradas();
        expect(entrada).toEqual({
            severity: 'INFO',
            message: 'GET /api/personas 200 7ms',
            requestId: expect.stringMatching(UUID),
            http: { method: 'GET', route: '/api/personas', status: 200, durationMs: 7 },
            time: expect.stringMatching(/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/),
        });
        expect(res.headers['x-request-id']).toBe(entrada.requestId);
    });

    test.each([
        ['/api/personas', 200, 'INFO'],
        ['/api/personas/7', 404, 'WARNING'],
        ['/api/falla', 503, 'ERROR'],
    ])('GET %s → %s con severity %s', async (path, status, severity) => {
        const c = capturar();

        await request(appConLogger(c.write)).get(path);

        expect(c.entradas()[0]).toMatchObject({ severity, http: { status } });
        expect(c.lineas[0].severity).toBe(severity);
    });

    test('cada request tiene un requestId distinto y no se acepta el que manda el cliente', async () => {
        const c = capturar();
        const a = appConLogger(c.write);

        const r1 = await request(a).get('/api/personas').set('X-Request-Id', 'del-cliente');
        const r2 = await request(a).get('/api/personas');

        const [e1, e2] = c.entradas();
        expect(e1.requestId).not.toBe(e2.requestId);
        expect(e1.requestId).not.toBe('del-cliente');
        expect(r1.headers['x-request-id']).toBe(e1.requestId);
        expect(r2.headers['x-request-id']).toBe(e2.requestId);
    });
});

describe('createRequestLogger: sanitización', () => {
    test('sin query string, parámetros de path, headers, cookies, cuerpo ni IP', async () => {
        const c = capturar();
        const token = jwt.sign({ sub: 1 }, 'otro-secreto');
        const a = appConLogger(c.write);

        await request(a)
            .post('/api/personas?q=20123456783&view=ALL')
            .set('Authorization', `Bearer ${token}`)
            .set('Cookie', 'session=cookie-secreta')
            .set('X-Forwarded-For', '203.0.113.9')
            .send({ password: 'clave-secreta', dni: '30111222' });
        await request(a).get('/api/personas/dni-30111222');
        await request(a).get('/desconocida/dato-sensible');

        const todo = c.lineas.map((l) => l.line).join('\n');
        for (const texto of [token, 'Bearer', 'cookie-secreta', '20123456783', '?', 'clave-secreta', '30111222', 'dato-sensible', '203.0.113.9', '127.0.0.1', '::ffff']) {
            expect(todo).not.toContain(texto);
        }
        expect(c.entradas().map((e) => e.http.route)).toEqual(['/api/personas', '/api/personas/:id', '<unmatched>']);
    });

    test('ruta protegida sin token válido: 401 WARNING, sin el token en el log', async () => {
        const c = capturar();
        const token = jwt.sign({ sub: 1 }, 'firma-que-no-corresponde');
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

        const res = await request(appConLogger(c.write)).get('/api/protegida').set('Authorization', `Bearer ${token}`);
        warn.mockRestore();

        expect(res.status).toBe(401);
        expect(c.entradas()[0]).toMatchObject({ severity: 'WARNING', http: { route: '/api/protegida', status: 401 } });
        expect(c.lineas[0].line).not.toContain(token);
    });
});

describe('createRequestLogger: correlación con Cloud Trace y errores', () => {
    test('con traceparent válido y proyecto: trace, spanId y trace_sampled', async () => {
        const c = capturar();

        await request(appConLogger(c.write, PROJECT)).get('/api/personas').set('traceparent', `00-${TRACE_ID}-00f067aa0ba902b7-01`);

        expect(c.entradas()[0]).toMatchObject({
            'logging.googleapis.com/trace': `projects/${PROJECT}/traces/${TRACE_ID}`,
            'logging.googleapis.com/spanId': '00f067aa0ba902b7',
            'logging.googleapis.com/trace_sampled': true,
        });
    });

    test('sin configuración de GCP (sin proyecto): funciona y omite la correlación', async () => {
        const c = capturar();

        const res = await request(appConLogger(c.write)).get('/api/personas').set('traceparent', `00-${TRACE_ID}-00f067aa0ba902b7-01`);

        expect(res.status).toBe(200);
        expect(Object.keys(c.entradas()[0]).some((k) => k.startsWith('logging.googleapis.com/'))).toBe(false);
    });

    test('un header de traza inválido se omite y no se copia al log', async () => {
        const c = capturar();

        await request(appConLogger(c.write, PROJECT)).get('/api/personas').set('traceparent', '00-<script>-x-01');

        const [entrada] = c.entradas();
        expect(Object.keys(entrada).some((k) => k.startsWith('logging.googleapis.com/'))).toBe(false);
        expect(c.lineas[0].line).not.toContain('<script>');
    });

    test('el log HTTP y el del handler de errores comparten requestId y traza', async () => {
        const c = capturar();
        const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);

        const res = await request(appConLogger(c.write, PROJECT))
            .get('/api/boom')
            .set('X-Cloud-Trace-Context', `${TRACE_ID}/1;o=1`);
        const errores = consoleError.mock.calls.map((args) => JSON.parse(args[0]));
        consoleError.mockRestore();

        expect(res.status).toBe(500);
        const [http] = c.entradas();
        expect(http).toMatchObject({ severity: 'ERROR', http: { route: '/api/boom', status: 500 } });
        expect(errores).toHaveLength(1);
        expect(errores[0]).toMatchObject({
            severity: 'ERROR',
            message: 'Error no manejado',
            requestId: http.requestId,
            'logging.googleapis.com/trace': `projects/${PROJECT}/traces/${TRACE_ID}`,
            'logging.googleapis.com/spanId': '0000000000000001',
        });
        expect(res.headers['x-request-id']).toBe(http.requestId);
    });

    test('deshabilitado: no escribe, pero asigna el requestId', async () => {
        const c = capturar();
        const a = express();
        a.use(createRequestLogger({ enabled: false, write: c.write }));
        a.get('/x', (_req, res) => res.sendStatus(204));

        const res = await request(a).get('/x');

        expect(c.lineas).toHaveLength(0);
        expect(res.headers['x-request-id']).toMatch(UUID);
    });
});

describe('logger de la app en NODE_ENV=test', () => {
    test('no escribe requests en consola y devuelve X-Request-Id', async () => {
        const consoleLog = jest.spyOn(console, 'log').mockImplementation(() => undefined);

        const res = await request(app).get('/health');
        await request(app).get('/api/ruta-inexistente?q=algo');

        expect(consoleLog).not.toHaveBeenCalled();
        expect(res.headers['x-request-id']).toMatch(UUID);
        consoleLog.mockRestore();
    });
});
