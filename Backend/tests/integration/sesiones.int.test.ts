// Autenticación y sesiones (D4.2A) de punta a punta: API real, Argon2id real y PostgreSQL. Nada mockeado.
import { createHash } from 'node:crypto';
import request from 'supertest';
import app from '../../src/app';
import { hashPassword } from '../../src/services/password.service';
import {
    eliminarSesionesAntiguas,
    SESION_DURACION_MS,
    SESION_INACTIVIDAD_MS,
    SESION_RETENCION_MS,
    validarSesion,
} from '../../src/services/sesion.service';
import { loginLimits } from '../../src/utils/loginLimits';
import { cookieHeader, CSRF, useTestWebEnv } from '../support/http';
import { crearInmobiliaria, crearPersona, crearUsuario, prisma, resetDb } from './support/db';

useTestWebEnv({ authIdentity: 'real', env: { DATABASE_URL: process.env.TEST_DATABASE_URL } });

type Metodo = 'get' | 'post' | 'put' | 'patch';
const CLAVE = 'clave-segura-1';
const MINUTO = 60 * 1000;
const HORA = 60 * MINUTO;

let hash: string;
beforeAll(async () => { hash = await hashPassword(CLAVE); });
beforeEach(async () => {
    await resetDb();
    loginLimits.reset();
});
afterAll(() => prisma.$disconnect());

const cuenta = (...[role, extra]: Parameters<typeof crearUsuario>) => crearUsuario(role, { password: hash, ...extra });
const login = (email: string, password = CLAVE) => request(app).post('/api/auth/login').set(CSRF).send({ email, password });
const credencialDe = (res: request.Response) => /^__session=([^;]+)/.exec(res.headers['set-cookie']?.[0] ?? '')?.[1] ?? '';

/** Inicia sesión por HTTP y devuelve la credencial de la cookie. */
async function entrar(email: string, password = CLAVE): Promise<string> {
    const res = await login(email, password);
    expect(res.status).toBe(200);
    return credencialDe(res);
}
const con = (credencial: string) => (metodo: Metodo, ruta: string, body?: object) => {
    const req = request(app)[metodo](`/api${ruta}`).set(cookieHeader(credencial));
    return body ? req.send(body) : req;
};
const acceso = async (credencial: string) => (await con(credencial)('get', '/auth/me')).status;
const donde = (credencial: string) => ({ tokenHash: createHash('sha256').update(credencial).digest('hex') });
const fila = (credencial: string) => prisma.sesion.findUniqueOrThrow({ where: donde(credencial) });
/** Corre hacia atrás los tiempos de una sesión, como si hubieran pasado `ms`. */
async function envejecer(credencial: string, { actividad = 0, vence = 0 }: { actividad?: number; vence?: number }) {
    const s = await fila(credencial);
    await prisma.sesion.update({
        where: { id: s.id },
        data: { lastActivityAt: new Date(s.lastActivityAt.getTime() - actividad), expiresAt: new Date(s.expiresAt.getTime() - vence) },
    });
}
const eventos = async (targetUserId: number) =>
    (await prisma.auditoriaUsuario.findMany({ where: { targetUserId }, orderBy: { id: 'asc' } })).map(({ accion, detalles }) => ({ accion, detalles }));

describe('login', () => {
    test('crea una sesión de 12 horas y en la base queda solo el hash de la credencial', async () => {
        const inmo = await crearInmobiliaria();
        const u = await cuenta('INMOBILIARIA', { inmobiliariaId: inmo.id });

        const res = await login(u.email.toUpperCase());

        const credencial = credencialDe(res);
        expect(credencial).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(res.body).toEqual({
            success: true,
            data: {
                user: {
                    id: u.id, username: u.username, email: u.email, role: 'INMOBILIARIA',
                    createdAt: u.createdAt.toISOString(), inmobiliariaId: inmo.id, inmobiliariaNombre: inmo.nombre,
                },
            },
        });
        const sesion = await fila(credencial);
        expect(sesion).toMatchObject({ userId: u.id, revokedAt: null });
        expect(sesion.expiresAt.getTime() - sesion.createdAt.getTime()).toBe(SESION_DURACION_MS);
        expect(JSON.stringify(sesion)).not.toContain(credencial);
        expect(res.text).not.toContain(credencial);
    });

    test('todos los rechazos responden igual, sin cookie ni sesión', async () => {
        const inmoBaja = await crearInmobiliaria({ estadoOperativo: 'ELIMINADO', fechaBaja: new Date() });
        const activa = await cuenta('GESTOR');
        const emails = [
            (await cuenta('TECNICO', { estado: 'INACTIVO' })).email,
            (await cuenta('TECNICO', { estado: 'PENDIENTE_ACTIVACION', activadoAt: null, password: null })).email,
            (await cuenta('INMOBILIARIA', { inmobiliariaId: inmoBaja.id })).email,
            // Un hash bcrypt anterior a D4.2A no sirve, ni siquiera con su contraseña correcta.
            (await cuenta('TECNICO', { password: '$2b$10$CwTycUXWue0Thq9StjUM0uJ8.1Cl3Gl0yZ4Lx0Yyq5cG5VYvG8y3G' })).email,
            'nadie@federala.test',
        ];
        const respuestas = [await login(activa.email, 'otra-clave'), ...(await Promise.all(emails.map((e) => login(e))))];
        for (const res of respuestas) {
            expect([res.status, res.body]).toEqual([401, { success: false, code: 'UNAUTHORIZED', message: 'Credenciales inválidas' }]);
            expect(res.headers['set-cookie']).toBeUndefined();
        }
        expect(await prisma.sesion.count()).toBe(0);
    });
});

describe('ciclo de una sesión', () => {
    test('las sesiones de una cuenta son independientes y el logout cierra solo la propia', async () => {
        const u = await cuenta('TECNICO');
        const [a, b] = [await entrar(u.email), await entrar(u.email)];
        expect(a).not.toBe(b);
        expect([await acceso(a), await acceso(b)]).toEqual([200, 200]);

        expect((await con(a)('post', '/auth/logout')).status).toBe(204);

        // La cookie vieja, reenviada, ya no sirve.
        expect([await acceso(a), await acceso(b)]).toEqual([401, 200]);
        const { revokedAt } = await fila(a);
        expect(revokedAt).not.toBeNull();
        // Idempotente: repetirlo responde igual y conserva la fecha original.
        expect((await con(a)('post', '/auth/logout')).status).toBe(204);
        expect((await fila(a)).revokedAt).toEqual(revokedAt);
    });

    test('volver a iniciar sesión en el mismo navegador cierra la anterior', async () => {
        const u = await cuenta('TECNICO');
        const [vieja, otroNavegador] = [await entrar(u.email), await entrar(u.email)];
        const res = await login(u.email).set(cookieHeader(vieja));
        expect(res.status).toBe(200);
        expect([await acceso(vieja), await acceso(otroNavegador), await acceso(credencialDe(res))]).toEqual([401, 200, 200]);
    });

    test('un login fallido no cierra la sesión que el navegador tenía', async () => {
        const u = await cuenta('TECNICO');
        const vigente = await entrar(u.email);
        expect((await login(u.email, 'otra-clave').set(cookieHeader(vigente))).status).toBe(401);
        expect(await acceso(vigente)).toBe(200);
    });

    test('/auth/me devuelve los datos vigentes, no los del momento del login', async () => {
        const u = await cuenta('TECNICO');
        const credencial = await entrar(u.email);
        await prisma.user.update({ where: { id: u.id }, data: { username: 'Otro nombre' } });
        const res = await con(credencial)('get', '/auth/me');
        expect(res.body.data.user).toMatchObject({ id: u.id, username: 'Otro nombre', role: 'TECNICO' });
        expect(res.text).not.toMatch(/password|argon2|estado|token/i);
        expect((await request(app).get('/api/auth/me')).status).toBe(401);
    });
});

describe('vencimiento y actividad', () => {
    test('vence a las 12 horas aunque siga en uso', async () => {
        const u = await cuenta('TECNICO');
        const credencial = await entrar(u.email);
        const { createdAt } = await fila(credencial);
        const t = (ms: number) => new Date(createdAt.getTime() + ms);

        // Un uso cada 20 minutos la mantiene activa hasta el límite absoluto.
        for (let ms = 20 * MINUTO; ms < SESION_DURACION_MS; ms += 20 * MINUTO) {
            expect(await validarSesion(credencial, { ahora: t(ms) })).not.toBeNull();
        }
        expect(await validarSesion(credencial, { ahora: t(SESION_DURACION_MS - 1) })).not.toBeNull();
        expect(await validarSesion(credencial, { ahora: t(SESION_DURACION_MS) })).toBeNull();
        expect((await fila(credencial)).expiresAt).toEqual(t(SESION_DURACION_MS));
    });

    test('vence a los 30 minutos sin actividad y un request posterior no la recupera', async () => {
        const u = await cuenta('TECNICO');
        const [casi, vencida] = [await entrar(u.email), await entrar(u.email)];
        await envejecer(casi, { actividad: SESION_INACTIVIDAD_MS - MINUTO });
        await envejecer(vencida, { actividad: SESION_INACTIVIDAD_MS });
        expect((await con(casi)('get', '/lotes')).status).toBe(200);
        expect((await con(vencida)('get', '/lotes')).status).toBe(401);
        expect((await con(vencida)('get', '/lotes')).status).toBe(401);
    });

    test('la actividad se escribe como máximo una vez por minuto', async () => {
        const u = await cuenta('TECNICO');
        const credencial = await entrar(u.email);
        const inicial = (await fila(credencial)).lastActivityAt;
        await con(credencial)('get', '/lotes');
        expect((await fila(credencial)).lastActivityAt).toEqual(inicial);

        await envejecer(credencial, { actividad: 2 * MINUTO });
        // xmin cambia con cada escritura de la fila: varios requests simultáneos dejan una sola.
        await Promise.all(Array.from({ length: 8 }, () => con(credencial)('get', '/lotes')));
        const [{ xmin: primera }] = await prisma.$queryRaw<Array<{ xmin: string }>>`SELECT xmin::text FROM "Sesion"`;
        const renovada = (await fila(credencial)).lastActivityAt;
        expect(renovada.getTime()).toBeGreaterThanOrEqual(inicial.getTime());
        await con(credencial)('get', '/lotes');
        const [{ xmin: despues }] = await prisma.$queryRaw<Array<{ xmin: string }>>`SELECT xmin::text FROM "Sesion"`;
        expect(despues).toBe(primera);
    });

    test('/auth/me y los requests automáticos no cuentan como actividad', async () => {
        const u = await cuenta('TECNICO');
        const credencial = await entrar(u.email);
        await envejecer(credencial, { actividad: 5 * MINUTO });
        const antes = (await fila(credencial)).lastActivityAt;
        expect(await acceso(credencial)).toBe(200);
        expect((await con(credencial)('get', '/lotes').set('X-Session-Activity', 'passive')).status).toBe(200);
        expect((await fila(credencial)).lastActivityAt).toEqual(antes);
        await con(credencial)('get', '/lotes');
        expect((await fila(credencial)).lastActivityAt.getTime()).toBeGreaterThan(antes.getTime());
    });
});

describe('revocación por cambios administrativos', () => {
    /** Administrador con sesión y una cuenta con dos sesiones abiertas. */
    async function escenario(role: 'TECNICO' | 'INMOBILIARIA' = 'TECNICO') {
        const administrador = await cuenta('ADMINISTRADOR');
        const inmo = role === 'INMOBILIARIA' ? await crearInmobiliaria() : null;
        const u = await cuenta(role, { inmobiliariaId: inmo?.id });
        const admin = con(await entrar(administrador.email));
        const sesiones = [await entrar(u.email), await entrar(u.email)];
        return { administrador, admin, u, sesiones };
    }
    const accesos = (sesiones: string[]) => Promise.all(sesiones.map(acceso));

    test.each<[string, object, string]>([
        ['rol', { rol: 'GESTOR' }, 'CAMBIO_ROL'],
        ['email', { email: 'nuevo@federala.test' }, 'CAMBIO_EMAIL'],
    ])('cambiar %s cierra todas las sesiones de la cuenta y lo audita', async (_caso, cambio, accion) => {
        const { admin, u, sesiones } = await escenario();
        const ajena = await entrar((await cuenta('TECNICO')).email);
        expect((await admin('put', `/usuarios/${u.id}`, cambio)).status).toBe(200);
        expect(await accesos(sesiones)).toEqual([401, 401]);
        // Ni la de otra cuenta ni la de quien hizo el cambio.
        expect(await acceso(ajena)).toBe(200);
        expect((await admin('get', '/auth/me')).status).toBe(200);

        const auditados = await eventos(u.id);
        expect(auditados.map((e) => e.accion)).toEqual([accion, 'REVOCACION_SESIONES']);
        expect(auditados[1].detalles).toEqual({ motivos: [accion], sesiones: 2 });
    });

    test('cambiar la inmobiliaria cierra las sesiones; la nueva ve solo los datos de la nueva', async () => {
        const { admin, u, sesiones } = await escenario('INMOBILIARIA');
        const destino = await crearInmobiliaria();
        await crearPersona({ inmobiliariaId: u.inmobiliariaId });
        const propia = await crearPersona({ inmobiliariaId: destino.id });

        expect((await admin('put', `/usuarios/${u.id}`, { inmobiliariaId: destino.id })).status).toBe(200);
        expect(await accesos(sesiones)).toEqual([401, 401]);

        const res = await con(await entrar(u.email))('get', '/personas');
        expect(res.status).toBe(200);
        expect(res.body.personas.map((p: { idPersona: number }) => p.idPersona)).toEqual([propia.id]);
    });

    test('cambiar solo el nombre, o un cambio rechazado, no cierra sesiones', async () => {
        const { administrador, admin, u, sesiones } = await escenario();
        expect((await admin('put', `/usuarios/${u.id}`, { username: 'Otro', rol: 'TECNICO', email: u.email })).status).toBe(200);
        expect((await admin('put', `/usuarios/${u.id}`, { email: administrador.email })).status).toBe(409);
        expect(await accesos(sesiones)).toEqual([200, 200]);

        // Último administrador: la operación se rechaza y su sesión sigue.
        expect((await admin('patch', `/usuarios/${administrador.id}/desactivar`)).status).toBe(409);
        expect((await admin('put', `/usuarios/${administrador.id}`, { rol: 'GESTOR' })).status).toBe(409);
        expect((await admin('get', '/auth/me')).status).toBe(200);
    });

    test('quien recupera su propia cuenta con un enlace debe volver a entrar con la contraseña nueva', async () => {
        const { administrador, admin } = await escenario();
        const { token } = (await admin('post', `/usuarios/${administrador.id}/enlaces/recuperacion`)).body.data;
        expect((await admin('get', '/auth/me')).status).toBe(200);
        expect((await admin('post', '/auth/recuperar', { token, password: 'clave-nueva-1' })).status).toBe(200);
        expect((await admin('get', '/auth/me')).status).toBe(401);
        expect((await login(administrador.email)).status).toBe(401);
        expect((await login(administrador.email, 'clave-nueva-1')).status).toBe(200);
    });

    test('desactivar cierra las sesiones; reactivar no las recupera', async () => {
        const { admin, u, sesiones } = await escenario();
        expect((await admin('patch', `/usuarios/${u.id}/desactivar`)).status).toBe(200);
        expect(await accesos(sesiones)).toEqual([401, 401]);
        expect((await admin('patch', `/usuarios/${u.id}/reactivar`)).status).toBe(200);
        expect(await accesos(sesiones)).toEqual([401, 401]);
        expect(await acceso(await entrar(u.email))).toBe(200);
        expect((await eventos(u.id)).map((e) => e.accion)).toEqual(['DESACTIVACION', 'REVOCACION_SESIONES', 'REACTIVACION']);
    });

    test('la baja de una inmobiliaria cierra las sesiones de sus cuentas y reactivarla no las recupera', async () => {
        const { admin, u: quique, sesiones } = await escenario('INMOBILIARIA');
        const maria = await cuenta('INMOBILIARIA', { inmobiliariaId: quique.inmobiliariaId });
        const sinSesiones = await cuenta('INMOBILIARIA', { inmobiliariaId: quique.inmobiliariaId });
        const ajena = await entrar((await cuenta('INMOBILIARIA', { inmobiliariaId: (await crearInmobiliaria()).id })).email);
        const deLaInmobiliaria = [...sesiones, await entrar(maria.email)];

        expect((await admin('patch', `/inmobiliarias/${quique.inmobiliariaId}/eliminar`)).status).toBe(200);
        expect(await accesos(deLaInmobiliaria)).toEqual([401, 401, 401]);
        expect(await acceso(ajena)).toBe(200);
        expect((await login(maria.email)).status).toBe(401);

        expect((await admin('patch', `/inmobiliarias/${quique.inmobiliariaId}/reactivar`)).status).toBe(200);
        expect(await accesos(deLaInmobiliaria)).toEqual([401, 401, 401]);
        expect(await acceso(await entrar(maria.email))).toBe(200);

        // Un evento por cuenta con sesiones abiertas; el estado de cada cuenta no cambió.
        expect(await eventos(quique.id)).toEqual([{ accion: 'REVOCACION_SESIONES', detalles: { motivos: ['BAJA_INMOBILIARIA'], sesiones: 2 } }]);
        expect(await eventos(maria.id)).toEqual([{ accion: 'REVOCACION_SESIONES', detalles: { motivos: ['BAJA_INMOBILIARIA'], sesiones: 1 } }]);
        expect(await eventos(sinSesiones.id)).toEqual([]);
        expect(await prisma.user.count({ where: { inmobiliariaId: quique.inmobiliariaId, estado: 'ACTIVO' } })).toBe(3);
    });

    test('si falla la revocación, el cambio tampoco se aplica', async () => {
        const { admin, u, sesiones } = await escenario();
        await prisma.$executeRawUnsafe(`ALTER TABLE "Sesion" ADD CONSTRAINT "prueba_falla" CHECK ("revokedAt" IS NULL) NOT VALID`);
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
            expect((await admin('patch', `/usuarios/${u.id}/desactivar`)).status).toBe(500);
        } finally {
            await prisma.$executeRawUnsafe(`ALTER TABLE "Sesion" DROP CONSTRAINT "prueba_falla"`);
            jest.restoreAllMocks();
        }
        expect((await prisma.user.findUniqueOrThrow({ where: { id: u.id } })).estado).toBe('ACTIVO');
        expect(await eventos(u.id)).toEqual([]);
        expect(await accesos(sesiones)).toEqual([200, 200]);
    });
});

describe('limpieza', () => {
    test('borra las que vencieron hace más de 30 días y conserva las demás', async () => {
        const u = await cuenta('TECNICO');
        const [vieja, enRetencion, activa] = [await entrar(u.email), await entrar(u.email), await entrar(u.email)];
        await envejecer(vieja, { vence: SESION_DURACION_MS + SESION_RETENCION_MS + MINUTO });
        await envejecer(enRetencion, { vence: SESION_DURACION_MS + SESION_RETENCION_MS - HORA });
        await con(enRetencion)('post', '/auth/logout');

        expect(await eliminarSesionesAntiguas()).toBe(1);
        expect(await eliminarSesionesAntiguas()).toBe(0);

        expect(await prisma.sesion.count()).toBe(2);
        expect(await acceso(activa)).toBe(200);
        expect(await prisma.user.count()).toBe(1);
    });
});
