// Sesiones de la cuenta propia (D4.3C) de punta a punta: API real, sesiones y Argon2id reales y PostgreSQL.
// Nada mockeado. Las carreras están en cuenta.sesiones.concurrencia.int.test.ts.
import { createHash } from 'node:crypto';
import request from 'supertest';
import app from '../../src/app';
import { hashPassword } from '../../src/services/password.service';
import { crearSesion, SESION_INACTIVIDAD_MS } from '../../src/services/sesion.service';
import { loginLimits } from '../../src/utils/loginLimits';
import { cookieHeader, CSRF, useTestWebEnv } from '../support/http';
import { crearInmobiliaria, crearUsuario, prisma, resetDb } from './support/db';

useTestWebEnv({ authIdentity: 'real', env: { DATABASE_URL: process.env.TEST_DATABASE_URL } });

const CLAVE = 'clave-segura-1';
const ROLES = ['ADMINISTRADOR', 'GESTOR', 'INMOBILIARIA', 'TECNICO'] as const;
const CHROME_WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const SAFARI_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';

let hash: string;
beforeAll(async () => { hash = await hashPassword(CLAVE); });
beforeEach(async () => {
    await resetDb();
    loginLimits.reset();
});
afterAll(() => prisma.$disconnect());

async function cuenta(role: (typeof ROLES)[number] = 'TECNICO') {
    const inmobiliariaId = role === 'INMOBILIARIA' ? (await crearInmobiliaria()).id : null;
    return crearUsuario(role, { password: hash, inmobiliariaId });
}
async function entrar(email: string, userAgent = CHROME_WINDOWS): Promise<string> {
    const res = await request(app).post('/api/auth/login').set(CSRF).set('User-Agent', userAgent).send({ email, password: CLAVE });
    expect(res.status).toBe(200);
    return /^__session=([^;]+)/.exec(res.headers['set-cookie'][0])![1];
}
const idDe = async (credencial: string) =>
    (await prisma.sesion.findUniqueOrThrow({ where: { tokenHash: createHash('sha256').update(credencial).digest('hex') } })).id;
const me = (credencial: string) => request(app).get('/api/auth/me').set(cookieHeader(credencial));
const listar = (credencial: string) => request(app).get('/api/cuenta/sesiones').set(cookieHeader(credencial));
const revocar = (credencial: string, id: number) => request(app).patch(`/api/cuenta/sesiones/${id}/revocar`).set(cookieHeader(credencial)).send();
const revocarOtras = (credencial: string) => request(app).patch('/api/cuenta/sesiones/revocar-otras').set(cookieHeader(credencial)).send();
const eventos = async (targetUserId: number) =>
    (await prisma.auditoriaUsuario.findMany({ where: { targetUserId }, orderBy: { id: 'asc' } }))
        .map(({ accion, actorId, detalles }) => ({ accion, actorId, detalles }));

describe('GET /api/cuenta/sesiones', () => {
    test.each(ROLES)('%s ve solo sus sesiones vigentes, con la actual marcada y el dispositivo', async (role) => {
        const u = await cuenta(role);
        const actual = await entrar(u.email);
        const otra = await entrar(u.email, SAFARI_IPHONE);
        // Sesiones que no deben aparecer: de otra cuenta, cerrada, vencida por inactividad y anterior a D4.3C.
        const ajena = await cuenta('TECNICO');
        await entrar(ajena.email);
        const cerrada = await entrar(u.email);
        await request(app).post('/api/auth/logout').set(cookieHeader(cerrada));
        const inactiva = await entrar(u.email);
        await prisma.sesion.update({ where: { id: await idDe(inactiva) }, data: { lastActivityAt: new Date(Date.now() - SESION_INACTIVIDAD_MS - 1000) } });
        const anterior = await prisma.$transaction((tx) => crearSesion(tx, u.id));

        const res = await listar(actual);

        expect(res.status).toBe(200);
        const sesiones = res.body.data.sesiones;
        expect(sesiones.map((s: { id: number }) => s.id).sort()).toEqual([await idDe(actual), await idDe(otra), await idDe(anterior)].sort());
        expect(sesiones.filter((s: { actual: boolean }) => s.actual).map((s: { id: number }) => s.id)).toEqual([await idDe(actual)]);
        const porId = new Map(sesiones.map((s: { id: number }) => [s.id, s]));
        expect(porId.get(await idDe(actual))).toMatchObject({ dispositivo: 'Chrome · Windows', actual: true });
        expect(porId.get(await idDe(otra))).toMatchObject({ dispositivo: 'Safari · iOS', actual: false });
        expect(porId.get(await idDe(anterior))).toMatchObject({ dispositivo: null, actual: false });
        for (const s of sesiones) {
            expect(Object.keys(s).sort()).toEqual(['actual', 'createdAt', 'dispositivo', 'expiresAt', 'id', 'lastActivityAt', 'venceAt']);
            const vence = Math.min(Date.parse(s.expiresAt), Date.parse(s.lastActivityAt) + SESION_INACTIVIDAD_MS);
            expect(Date.parse(s.venceAt)).toBe(vence);
        }
        // Ni el hash, ni la credencial, ni el User-Agent salen en la respuesta ni quedan en la base.
        const texto = JSON.stringify(res.body);
        expect(texto).not.toContain(actual);
        expect(texto).not.toMatch(/tokenHash|Mozilla|131\.0/);
        const guardados = await prisma.sesion.findMany({ where: { userId: u.id }, select: { dispositivo: true } });
        expect(guardados.every((g) => g.dispositivo === null || ['Chrome · Windows', 'Safari · iOS'].includes(g.dispositivo))).toBe(true);
    });

    test('sin sesión, o con una sesión cerrada, responde 401', async () => {
        const u = await cuenta();
        const c = await entrar(u.email);
        await request(app).post('/api/auth/logout').set(cookieHeader(c));
        expect((await listar(c)).status).toBe(401);
        expect((await request(app).get('/api/cuenta/sesiones')).status).toBe(401);
    });
});

describe('PATCH /api/cuenta/sesiones/:id/revocar', () => {
    test.each(ROLES)('%s cierra otra sesión propia: deja de valer, la actual sigue y se audita una vez', async (role) => {
        const u = await cuenta(role);
        const [actual, otra] = [await entrar(u.email), await entrar(u.email)];
        const id = await idDe(otra);

        const res = await revocar(actual, id);

        expect([res.status, res.body]).toEqual([200, { success: true, data: { revocada: true } }]);
        expect(res.headers['set-cookie']).toBeUndefined();
        expect([(await me(otra)).status, (await me(actual)).status]).toEqual([401, 200]);
        expect(await eventos(u.id)).toEqual([
            { accion: 'REVOCACION_SESIONES', actorId: u.id, detalles: { motivos: ['CIERRE_POR_TITULAR'], sesiones: 1 } },
        ]);

        // Idempotente: repetirlo no cambia nada ni vuelve a auditar.
        const otraVez = await revocar(actual, id);
        expect([otraVez.status, otraVez.body.data]).toEqual([200, { revocada: false }]);
        expect(await eventos(u.id)).toHaveLength(1);
    });

    test('una sesión propia vencida responde revocada: false, sin escribir ni auditar', async () => {
        const u = await cuenta();
        const [actual, vencida] = [await entrar(u.email), await entrar(u.email)];
        const id = await idDe(vencida);
        await prisma.sesion.update({ where: { id }, data: { expiresAt: new Date(Date.now() - 1000) } });
        expect((await revocar(actual, id)).body.data).toEqual({ revocada: false });
        expect((await prisma.sesion.findUniqueOrThrow({ where: { id } })).revokedAt).toBeNull();
        expect(await eventos(u.id)).toEqual([]);
    });

    test('la de otra cuenta responde igual que una inexistente (404) y no se toca', async () => {
        const [u, ajena] = [await cuenta(), await cuenta('ADMINISTRADOR')];
        const actual = await entrar(u.email);
        const deAjena = await entrar(ajena.email);
        for (const id of [await idDe(deAjena), 999_999]) {
            const res = await revocar(actual, id);
            expect([res.status, res.body]).toEqual([404, { success: false, code: 'NOT_FOUND', message: 'La sesión no existe.' }]);
        }
        expect((await me(deAjena)).status).toBe(200);
        expect([...await eventos(u.id), ...await eventos(ajena.id)]).toEqual([]);
    });

    test('la actual responde 409 SESION_ACTUAL y sigue abierta', async () => {
        const u = await cuenta();
        const actual = await entrar(u.email);
        const res = await revocar(actual, await idDe(actual));
        expect([res.status, res.body.code]).toEqual([409, 'SESION_ACTUAL']);
        expect((await me(actual)).status).toBe(200);
        expect(await eventos(u.id)).toEqual([]);
    });

    test('con la sesión del pedido cerrada responde 401 y no cierra nada', async () => {
        const u = await cuenta();
        const [actual, otra] = [await entrar(u.email), await entrar(u.email)];
        await request(app).post('/api/auth/logout').set(cookieHeader(actual));
        expect((await revocar(actual, await idDe(otra))).status).toBe(401);
        expect((await me(otra)).status).toBe(200);
    });
});

describe('PATCH /api/cuenta/sesiones/revocar-otras', () => {
    test.each(ROLES)('%s cierra todas las demás: conserva la actual, no toca otras cuentas ni enlaces, y audita una vez', async (role) => {
        const u = await cuenta(role);
        const ajena = await cuenta('TECNICO');
        const [actual, a, b] = [await entrar(u.email), await entrar(u.email), await entrar(u.email)];
        const deAjena = await entrar(ajena.email);
        // Una ya vencida no cuenta: no estaba abierta.
        const vencida = await entrar(u.email);
        await prisma.sesion.update({ where: { id: await idDe(vencida) }, data: { expiresAt: new Date(Date.now() - 1000) } });

        const res = await revocarOtras(actual);

        expect([res.status, res.body]).toEqual([200, { success: true, data: { revocadas: 2 } }]);
        expect(res.headers['set-cookie']).toBeUndefined();
        expect(await Promise.all([actual, a, b, deAjena].map(async (c) => (await me(c)).status))).toEqual([200, 401, 401, 200]);
        expect(await eventos(u.id)).toEqual([
            { accion: 'REVOCACION_SESIONES', actorId: u.id, detalles: { motivos: ['CIERRE_OTRAS_POR_TITULAR'], sesiones: 2 } },
        ]);
        expect(await eventos(ajena.id)).toEqual([]);

        const otraVez = await revocarOtras(actual);
        expect(otraVez.body.data).toEqual({ revocadas: 0 });
        expect(await eventos(u.id)).toHaveLength(1);
    });

    test('con la sesión del pedido cerrada responde 401 y no cierra nada', async () => {
        const u = await cuenta();
        const [actual, otra] = [await entrar(u.email), await entrar(u.email)];
        await request(app).post('/api/auth/logout').set(cookieHeader(actual));
        expect((await revocarOtras(actual)).status).toBe(401);
        expect((await me(otra)).status).toBe(200);
        expect(await eventos(u.id)).toEqual([]);
    });

    test('una cuenta desactivada no puede usarlo: 401', async () => {
        const u = await cuenta();
        const actual = await entrar(u.email);
        await prisma.user.update({ where: { id: u.id }, data: { estado: 'INACTIVO' } });
        expect((await revocarOtras(actual)).status).toBe(401);
    });
});

test('el login guarda solo la etiqueta del dispositivo; sin User-Agent reconocible queda nula', async () => {
    const u = await cuenta();
    const [conChrome, conCurl] = [await entrar(u.email), await entrar(u.email, 'curl/8.4.0')];
    const filas = await prisma.sesion.findMany({ where: { id: { in: [await idDe(conChrome), await idDe(conCurl)] } }, orderBy: { id: 'asc' } });
    expect(filas.map((f) => f.dispositivo)).toEqual(['Chrome · Windows', null]);
});
