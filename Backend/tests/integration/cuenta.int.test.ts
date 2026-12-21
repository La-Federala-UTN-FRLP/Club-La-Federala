// Cuenta propia (D4.3C) de punta a punta: API real, Argon2id real y PostgreSQL. Nada mockeado. Las carreras
// están en cuenta.concurrencia.int.test.ts.
import request from 'supertest';
import app from '../../src/app';
import { emitirEnlace } from '../../src/services/usuario.service';
import { hashPassword, verificarPassword } from '../../src/services/password.service';
import { cambioPasswordLimits, LOGIN_FALLOS_POR_CUENTA, loginLimits } from '../../src/utils/loginLimits';
import { cookieHeader, CSRF, useTestWebEnv } from '../support/http';
import { crearInmobiliaria, crearUsuario, prisma, resetDb } from './support/db';

useTestWebEnv({ authIdentity: 'real', env: { DATABASE_URL: process.env.TEST_DATABASE_URL } });

const ACTUAL = 'clave-segura-1';
const NUEVA = 'una frase nueva para la cuenta';
const ROLES = ['ADMINISTRADOR', 'GESTOR', 'INMOBILIARIA', 'TECNICO'] as const;

let hash: string;
beforeAll(async () => { hash = await hashPassword(ACTUAL); });
beforeEach(async () => {
    await resetDb();
    loginLimits.reset();
    cambioPasswordLimits.reset();
});
afterAll(() => prisma.$disconnect());

async function cuenta(role: (typeof ROLES)[number] = 'TECNICO', password = hash) {
    const inmobiliariaId = role === 'INMOBILIARIA' ? (await crearInmobiliaria()).id : null;
    return crearUsuario(role, { password, inmobiliariaId });
}
const login = (email: string, password = ACTUAL) => request(app).post('/api/auth/login').set(CSRF).send({ email, password });
async function entrar(email: string, password = ACTUAL): Promise<string> {
    const res = await login(email, password);
    expect(res.status).toBe(200);
    return /^__session=([^;]+)/.exec(res.headers['set-cookie']?.[0] ?? '')![1];
}
const me = (credencial: string) => request(app).get('/api/auth/me').set(cookieHeader(credencial));
const patchPerfil = (credencial: string, body: object) => request(app).patch('/api/cuenta/perfil').set(cookieHeader(credencial)).send(body);
const postPassword = (credencial: string, body: object = { passwordActual: ACTUAL, passwordNueva: NUEVA }) =>
    request(app).post('/api/cuenta/password').set(cookieHeader(credencial)).send(body);
const eventos = async (targetUserId: number) =>
    (await prisma.auditoriaUsuario.findMany({ where: { targetUserId }, orderBy: { id: 'asc' } }))
        .map(({ accion, actorId, detalles }) => ({ accion, actorId, detalles }));
const sesionesAbiertas = (userId: number) => prisma.sesion.count({ where: { userId, revokedAt: null } });
const enlacesAbiertos = (userId: number) => prisma.enlaceAcceso.count({ where: { userId, consumedAt: null, revokedAt: null } });

describe('PATCH /api/cuenta/perfil', () => {
    test.each(ROLES)('%s cambia su nombre: se ve en /auth/me, no cierra sesiones ni revoca enlaces y no se audita', async (role) => {
        const admin = await crearUsuario('ADMINISTRADOR');
        const u = await cuenta(role);
        const [una, otra] = [await entrar(u.email), await entrar(u.email)];
        await emitirEnlace(u.id, 'RECUPERACION', admin);
        const antes = await eventos(u.id);

        const res = await patchPerfil(una, { username: '  Nombre Nuevo ' });

        expect(res.status).toBe(200);
        const user = (await me(otra)).body.data.user;
        expect(res.body).toEqual({ success: true, data: { user } });
        expect(user).toMatchObject({ id: u.id, username: 'Nombre Nuevo', email: u.email, role });
        expect([(await me(una)).status, await sesionesAbiertas(u.id), await enlacesAbiertos(u.id)]).toEqual([200, 2, 1]);
        expect(await eventos(u.id)).toEqual(antes);
    });

    test('un campo que no es el nombre no cambia nada, tampoco el nombre', async () => {
        const u = await cuenta('GESTOR');
        const credencial = await entrar(u.email);
        for (const extra of [{ email: 'otro@federala.test' }, { rol: 'ADMINISTRADOR' }, { estado: 'INACTIVO' }]) {
            expect((await patchPerfil(credencial, { username: 'Otro', ...extra })).status).toBe(400);
        }
        expect(await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).toEqual(u);
    });

    test('la cuenta es siempre la de la sesión: no hay forma de elegir otra', async () => {
        const [u, otro] = [await cuenta(), await cuenta()];
        const res = await patchPerfil(await entrar(u.email), { username: 'Cambiado' });
        expect(res.body.data.user.id).toBe(u.id);
        expect((await prisma.user.findUniqueOrThrow({ where: { id: otro.id } })).username).toBe(otro.username);
    });
});

describe('POST /api/cuenta/password', () => {
    test.each(ROLES)('%s cambia su contraseña: cierra todas sus sesiones y enlaces, audita y hay que volver a entrar', async (role) => {
        const admin = await crearUsuario('ADMINISTRADOR');
        const u = await cuenta(role);
        const otroUsuario = await cuenta();
        const [actual, otra, ajena] = [await entrar(u.email), await entrar(u.email), await entrar(otroUsuario.email)];
        await emitirEnlace(u.id, 'RECUPERACION', admin);

        const res = await postPassword(actual);

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ success: true, message: expect.any(String) });
        expect(res.headers['set-cookie']?.[0]).toMatch(/^__session=;/);
        expect([(await me(actual)).status, (await me(otra)).status, (await me(ajena)).status]).toEqual([401, 401, 200]);
        expect([await sesionesAbiertas(u.id), await enlacesAbiertos(u.id)]).toEqual([0, 0]);

        const { password } = await prisma.user.findUniqueOrThrow({ where: { id: u.id } });
        expect(await verificarPassword(NUEVA, password)).toBe(true);
        expect((await login(u.email)).status).toBe(401);
        expect((await login(u.email, NUEVA)).status).toBe(200);

        expect((await eventos(u.id)).slice(-3)).toEqual([
            { accion: 'CAMBIO_PASSWORD', actorId: u.id, detalles: { origen: 'TITULAR' } },
            { accion: 'REVOCACION_ENLACES', actorId: u.id, detalles: { motivos: ['CAMBIO_PASSWORD'], enlaces: 1 } },
            { accion: 'REVOCACION_SESIONES', actorId: u.id, detalles: { motivos: ['CAMBIO_PASSWORD'], sesiones: 2 } },
        ]);
        const auditoria = JSON.stringify(await prisma.auditoriaUsuario.findMany());
        expect(auditoria).not.toContain(NUEVA);
        expect(auditoria).not.toContain(password!);
    });

    test('contraseña actual incorrecta: 400, la sesión sigue abierta y no cambia nada', async () => {
        const u = await cuenta();
        const credencial = await entrar(u.email);

        const res = await postPassword(credencial, { passwordActual: 'no-es-la-actual', passwordNueva: NUEVA });

        expect(res.status).toBe(400);
        expect(res.body.code).toBe('PASSWORD_ACTUAL_INCORRECTA');
        expect(res.headers['set-cookie']).toBeUndefined();
        expect((await me(credencial)).status).toBe(200);
        expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).password).toBe(hash);
        expect(await eventos(u.id)).toEqual([]);
    });

    test('aplica la política nueva y rechaza la misma contraseña, sin tocar la sesión', async () => {
        const u = await cuenta();
        const credencial = await entrar(u.email);
        const rechazos = [
            await postPassword(credencial, { passwordActual: ACTUAL, passwordNueva: 'corta-11-ch' }),
            await postPassword(credencial, { passwordActual: ACTUAL, passwordNueva: 'LaFederala2026' }),
            await postPassword(credencial, { passwordActual: ACTUAL, passwordNueva: ACTUAL }),
        ];
        expect(rechazos.map((r) => [r.status, r.body.code])).toEqual(Array(3).fill([400, 'VALIDATION_ERROR']));
        expect((await me(credencial)).status).toBe(200);
        expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).password).toBe(hash);
    });

    test('una contraseña anterior a la política sigue sirviendo para entrar y para cambiarla', async () => {
        const corta = 'vieja1';
        const u = await cuenta('TECNICO', await hashPassword(corta));
        const credencial = await entrar(u.email, corta);
        expect((await postPassword(credencial, { passwordActual: corta, passwordNueva: NUEVA })).status).toBe(200);
        expect((await login(u.email, NUEVA)).status).toBe(200);
    });

    test(`límite: ${LOGIN_FALLOS_POR_CUENTA} contraseñas actuales incorrectas bloquean el cambio de esa cuenta, no su login ni su sesión`, async () => {
        const u = await cuenta();
        const credencial = await entrar(u.email);
        for (let i = 0; i < LOGIN_FALLOS_POR_CUENTA; i++) {
            expect((await postPassword(credencial, { passwordActual: `incorrecta-${i}`, passwordNueva: NUEVA })).status).toBe(400);
        }
        const bloqueado = await postPassword(credencial);
        expect(bloqueado.status).toBe(429);
        expect(Number(bloqueado.headers['retry-after'])).toBeGreaterThan(0);
        expect((await me(credencial)).status).toBe(200);
        expect((await login(u.email)).status).toBe(200);
        expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).password).toBe(hash);
    });

    test('con una sesión ya cerrada responde 401 y no cambia nada', async () => {
        const u = await cuenta();
        const credencial = await entrar(u.email);
        await request(app).post('/api/auth/logout').set(cookieHeader(credencial));
        expect((await postPassword(credencial)).status).toBe(401);
        expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).password).toBe(hash);
    });
});
