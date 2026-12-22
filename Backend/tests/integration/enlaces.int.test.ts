// Activación y recuperación de cuentas (D4.3A) de punta a punta: API real, sesiones y Argon2id reales y
// PostgreSQL. Nada mockeado. Las carreras están en enlaces.concurrencia.int.test.ts.
import { createHash } from 'node:crypto';
import request from 'supertest';
import app from '../../src/app';
import { eliminarEnlacesAntiguos, ENLACE_RETENCION_MS } from '../../src/services/enlaceAcceso.service';
import { hashPassword } from '../../src/services/password.service';
import { loginLimits } from '../../src/utils/loginLimits';
import { cookieHeader, CSRF, useTestWebEnv } from '../support/http';
import { crearInmobiliaria, crearUsuario, prisma, resetDb } from './support/db';

useTestWebEnv({ authIdentity: 'real', env: { DATABASE_URL: process.env.TEST_DATABASE_URL } });

// Los topes de estas rutas se prueban en unit/security/enlaces.http.test.ts. Acá hay más rechazos de los
// que admiten, así que se apagan.
jest.mock('../../src/middlewares/enlaceRateLimit.middleware', () => ({
    ...jest.requireActual('../../src/middlewares/enlaceRateLimit.middleware'),
    enlaceRateLimiter: (_req: unknown, _res: unknown, next: () => void) => next(),
}));

type Metodo = 'get' | 'post' | 'put' | 'patch';
type Tipo = 'activacion' | 'recuperacion';
type Sesion = (metodo: Metodo, ruta: string, body?: object) => request.Test;
const CLAVE = 'clave-segura-1';
const NUEVA = '  clave Nueva 2 ';
const MINUTO = 60 * 1000;
const HORA = 60 * MINUTO;
const PENDIENTE = { estado: 'PENDIENTE_ACTIVACION', activadoAt: null, password: null } as const;

let hash: string;
let adminId: number;
let admin: Sesion;

const cuenta = (...[role, extra]: Parameters<typeof crearUsuario>) => crearUsuario(role, { password: hash, ...extra });
const leer = (id: number) => prisma.user.findUniqueOrThrow({ where: { id } });
const login = (email: string, password = CLAVE) => request(app).post('/api/auth/login').set(CSRF).send({ email, password });

/** Inicia sesión y devuelve con qué hacer requests con esa cookie. */
async function entrar(email: string, password = CLAVE): Promise<Sesion> {
    const res = await login(email, password);
    expect(res.status).toBe(200);
    const credencial = /^__session=([^;]+)/.exec(res.headers['set-cookie'][0])![1];
    return (metodo, ruta, body) => {
        const req = request(app)[metodo](`/api${ruta}`).set(cookieHeader(credencial));
        return body ? req.send(body) : req;
    };
}
const acceso = async (sesion: Sesion) => (await sesion('get', '/auth/me')).status;

beforeAll(async () => { hash = await hashPassword(CLAVE); });
beforeEach(async () => {
    await resetDb();
    loginLimits.reset();
    const a = await cuenta('ADMINISTRADOR');
    adminId = a.id;
    admin = await entrar(a.email);
});
afterAll(() => prisma.$disconnect());

const pedir = (id: number, tipo: Tipo) => admin('post', `/usuarios/${id}/enlaces/${tipo}`);
async function emitir(id: number, tipo: Tipo): Promise<string> {
    const res = await pedir(id, tipo);
    expect(res.status).toBe(201);
    return res.body.data.token;
}
const usar = (ruta: 'activar' | 'recuperar', token: string, password = NUEVA) =>
    request(app).post(`/api/auth/${ruta}`).set(CSRF).send({ token, password });
async function rechazado(ruta: 'activar' | 'recuperar', token: string) {
    const res = await usar(ruta, token);
    expect([res.status, res.body]).toEqual([400, {
        success: false, code: 'ENLACE_INVALIDO', message: 'El enlace no es válido o ya no está disponible. Pedí uno nuevo a la administración.',
    }]);
}
const sha256 = (token: string) => createHash('sha256').update(token).digest('hex');
const fila = (token: string) => prisma.enlaceAcceso.findUniqueOrThrow({ where: { tokenHash: sha256(token) } });
/** Corre hacia atrás los tiempos de un enlace, como si hubieran pasado `ms`. */
async function envejecer(token: string, ms: number) {
    const { id, createdAt, expiresAt } = await fila(token);
    await prisma.enlaceAcceso.update({ where: { id }, data: { createdAt: new Date(+createdAt - ms), expiresAt: new Date(+expiresAt - ms) } });
}
const eventos = async (targetUserId: number) =>
    (await prisma.auditoriaUsuario.findMany({ where: { targetUserId }, orderBy: { id: 'asc' } }))
        .map(({ actorId, accion, detalles }) => ({ actorId, accion, detalles }));
const acciones = async (id: number) => (await eventos(id)).map((e) => e.accion);

describe('activación', () => {
    test('el titular elige su contraseña y la cuenta queda activa, sin sesión iniciada', async () => {
        const creado = await admin('post', '/usuarios', { username: 'Ana', email: 'ana@federala.test', rol: 'TECNICO' });
        const { id } = creado.body.data.usuario;
        const token = await emitir(id, 'activacion');

        // La credencial sale una sola vez. En la base queda su hash y vence a las 48 horas.
        expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
        const enlace = await fila(token);
        expect(enlace).toMatchObject({ userId: id, tipo: 'ACTIVACION', createdById: adminId, consumedAt: null, revokedAt: null });
        expect(+enlace.expiresAt - +enlace.createdAt).toBe(48 * HORA);
        expect(JSON.stringify(enlace)).not.toContain(token);
        for (const ruta of ['/usuarios', `/usuarios/${id}`]) expect((await admin('get', ruta)).text).not.toMatch(/enlace|token/i);

        const res = await usar('activar', token);
        expect([res.status, res.body]).toEqual([200, { success: true, message: expect.any(String) }]);
        expect(res.headers['set-cookie']).toBeUndefined();
        expect(await prisma.sesion.count({ where: { userId: id } })).toBe(0);

        const activa = await leer(id);
        expect(activa.estado).toBe('ACTIVO');
        expect(activa.activadoAt).toEqual((await fila(token)).consumedAt);
        expect(activa.password).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
        // La contraseña es exactamente la que se escribió.
        expect((await login('ana@federala.test', NUEVA.trim())).status).toBe(401);
        expect((await login('ana@federala.test', NUEVA)).status).toBe(200);

        expect(await eventos(id)).toEqual([
            { actorId: adminId, accion: 'CREACION', detalles: { rol: 'TECNICO', estado: 'PENDIENTE_ACTIVACION', inmobiliariaId: null } },
            { actorId: adminId, accion: 'EMISION_ENLACE', detalles: { tipo: 'ACTIVACION', enlaceId: enlace.id, reemplazaAnterior: false } },
            { actorId: null, accion: 'ACTIVACION', detalles: { enlaceId: enlace.id, emitidoPor: adminId } },
        ]);
    });

    test('sirve una sola vez', async () => {
        const { id, email } = await cuenta('TECNICO', PENDIENTE);
        const token = await emitir(id, 'activacion');
        expect((await usar('activar', token)).status).toBe(200);
        const despues = await leer(id);

        const res = await usar('activar', token, 'otra-clave-3');
        expect(res.body.code).toBe('ENLACE_INVALIDO');
        expect(await leer(id)).toEqual(despues);
        expect((await login(email, 'otra-clave-3')).status).toBe(401);
    });

    test('vence a las 48 horas', async () => {
        const [a, b] = [await cuenta('TECNICO', PENDIENTE), await cuenta('TECNICO', PENDIENTE)];
        const [casi, vencido] = [await emitir(a.id, 'activacion'), await emitir(b.id, 'activacion')];
        await envejecer(casi, 48 * HORA - MINUTO);
        await envejecer(vencido, 48 * HORA);
        expect((await usar('activar', casi)).status).toBe(200);
        await rechazado('activar', vencido);
        expect((await leer(b.id)).estado).toBe('PENDIENTE_ACTIVACION');
    });

    test('regenerar invalida el anterior, también si ya había vencido', async () => {
        const { id } = await cuenta('TECNICO', PENDIENTE);
        const primero = await emitir(id, 'activacion');
        const segundo = await emitir(id, 'activacion');
        await envejecer(segundo, 72 * HORA);
        const tercero = await emitir(id, 'activacion');
        await rechazado('activar', primero);
        await rechazado('activar', segundo);
        expect((await usar('activar', tercero)).status).toBe(200);
        const reemplazos = (await eventos(id)).filter((e) => e.accion === 'EMISION_ENLACE').map((e) => (e.detalles as { reemplazaAnterior: boolean }).reemplazaAnterior);
        expect(reemplazos).toEqual([false, true, true]);
    });

    test('una cuenta activa o inactiva no recibe enlace de activación', async () => {
        for (const extra of [{}, { estado: 'INACTIVO' as const }, { ...PENDIENTE, estado: 'INACTIVO' as const }]) {
            const { id } = await cuenta('TECNICO', extra);
            expect((await pedir(id, 'activacion')).status).toBe(409);
            expect(await acciones(id)).toEqual([]);
        }
        expect(await prisma.enlaceAcceso.count()).toBe(0);
    });

    test('no sirve como enlace de recuperación, ni al revés', async () => {
        const [pendiente, activa] = [await cuenta('TECNICO', PENDIENTE), await cuenta('TECNICO')];
        const [activacion, recuperacion] = [await emitir(pendiente.id, 'activacion'), await emitir(activa.id, 'recuperacion')];
        await rechazado('recuperar', activacion);
        await rechazado('activar', recuperacion);
        expect((await usar('activar', activacion)).status).toBe(200);
        expect((await usar('recuperar', recuperacion)).status).toBe(200);
    });

    test('una contraseña rechazada por la política no gasta el enlace', async () => {
        const { id } = await cuenta('TECNICO', PENDIENTE);
        const token = await emitir(id, 'activacion');
        const res = await usar('activar', token, '12345');
        expect([res.status, res.body.code]).toEqual([400, 'VALIDATION_ERROR']);
        expect((await usar('activar', token)).status).toBe(200);
    });
});

describe('recuperación', () => {
    test('emitir no cambia el acceso; usar el enlace cambia la contraseña y cierra todas las sesiones', async () => {
        const u = await cuenta('TECNICO');
        const [s1, s2] = [await entrar(u.email), await entrar(u.email)];
        const token = await emitir(u.id, 'recuperacion');
        const enlace = await fila(token);
        expect(+enlace.expiresAt - +enlace.createdAt).toBe(30 * MINUTO);
        expect([await acceso(s1), await acceso(s2)]).toEqual([200, 200]);
        expect((await login(u.email)).status).toBe(200); // la contraseña anterior todavía sirve

        const res = await usar('recuperar', token);
        expect(res.status).toBe(200);
        expect(res.headers['set-cookie']).toBeUndefined();
        expect([await acceso(s1), await acceso(s2)]).toEqual([401, 401]);
        expect((await login(u.email)).status).toBe(401);
        expect((await login(u.email, NUEVA)).status).toBe(200);
        // Solo cambió la contraseña: activadoAt es el de siempre.
        expect(await leer(u.id)).toEqual({ ...u, password: expect.stringMatching(/^\$argon2id\$/) });
        // La sesión de quien lo emitió no se toca.
        expect(await acceso(admin)).toBe(200);

        expect(await eventos(u.id)).toEqual([
            { actorId: adminId, accion: 'EMISION_ENLACE', detalles: { tipo: 'RECUPERACION', enlaceId: enlace.id, reemplazaAnterior: false } },
            { actorId: null, accion: 'RECUPERACION', detalles: { enlaceId: enlace.id, emitidoPor: adminId } },
            { actorId: null, accion: 'REVOCACION_SESIONES', detalles: { motivos: ['RECUPERACION'], sesiones: 3 } },
        ]);
    });

    test('vence a los 30 minutos, sirve una vez y regenerar invalida el anterior', async () => {
        const { id } = await cuenta('TECNICO');
        const primero = await emitir(id, 'recuperacion');
        const segundo = await emitir(id, 'recuperacion');
        await rechazado('recuperar', primero);
        await envejecer(segundo, 30 * MINUTO);
        await rechazado('recuperar', segundo);
        const tercero = await emitir(id, 'recuperacion');
        await envejecer(tercero, 29 * MINUTO);
        expect((await usar('recuperar', tercero)).status).toBe(200);
        await rechazado('recuperar', tercero);
    });

    test('una cuenta inactiva o pendiente no se recupera', async () => {
        for (const extra of [{ estado: 'INACTIVO' as const }, PENDIENTE]) {
            expect((await pedir((await cuenta('TECNICO', extra)).id, 'recuperacion')).status).toBe(409);
        }
    });

    test('el último administrador puede recuperarse', async () => {
        const token = await emitir(adminId, 'recuperacion');
        expect((await usar('recuperar', token)).status).toBe(200);
        expect(await acceso(admin)).toBe(401);
        expect((await login((await leer(adminId)).email, NUEVA)).status).toBe(200);
    });
});

describe('revocación', () => {
    const escenario = async (tipo: Tipo) => {
        const inmo = await crearInmobiliaria();
        const u = await cuenta('INMOBILIARIA', { inmobiliariaId: inmo.id, ...(tipo === 'activacion' && PENDIENTE) });
        return { inmo, u, token: await emitir(u.id, tipo), ruta: tipo === 'activacion' ? 'activar' as const : 'recuperar' as const };
    };
    type Escenario = Awaited<ReturnType<typeof escenario>>;

    describe.each(['activacion', 'recuperacion'] as const)('enlace de %s', (tipo) => {
        test.each<[string, string, (e: Escenario) => Promise<request.Response>]>([
            ['desactivar la cuenta', 'DESACTIVACION', async ({ u }) => admin('patch', `/usuarios/${u.id}/desactivar`)],
            ['cambiar el email', 'CAMBIO_EMAIL', async ({ u }) => admin('put', `/usuarios/${u.id}`, { email: 'otro@federala.test' })],
            ['cambiar la inmobiliaria', 'CAMBIO_INMOBILIARIA', async ({ u }) => admin('put', `/usuarios/${u.id}`, { inmobiliariaId: (await crearInmobiliaria()).id })],
            ['dar de baja la inmobiliaria', 'BAJA_INMOBILIARIA', async ({ inmo }) => admin('patch', `/inmobiliarias/${inmo.id}/eliminar`)],
            ['revocar a pedido', 'SOLICITUD', async ({ u }) => admin('patch', `/usuarios/${u.id}/enlaces/revocar`)],
        ])('%s lo invalida y lo audita', async (_caso, motivo, cambiar) => {
            const e = await escenario(tipo);
            expect((await cambiar(e)).status).toBe(200);
            expect((await fila(e.token)).revokedAt).not.toBeNull();
            await rechazado(e.ruta, e.token);
            expect((await leer(e.u.id)).password).toBe(e.u.password);
            expect((await eventos(e.u.id)).find((x) => x.accion === 'REVOCACION_ENLACES'))
                .toEqual({ actorId: adminId, accion: 'REVOCACION_ENLACES', detalles: { motivos: [motivo], enlaces: 1 } });
        });
    });

    test('cambiar el rol también; cambiar solo el nombre, no', async () => {
        const u = await cuenta('TECNICO');
        const token = await emitir(u.id, 'recuperacion');
        expect((await admin('put', `/usuarios/${u.id}`, { username: 'Otro' })).status).toBe(200);
        expect((await fila(token)).revokedAt).toBeNull();
        expect((await admin('put', `/usuarios/${u.id}`, { rol: 'GESTOR' })).status).toBe(200);
        await rechazado('recuperar', token);
    });

    test('reactivar la cuenta o la inmobiliaria no recupera los enlaces; hay que emitir otro', async () => {
        const { inmo, u, token } = await escenario('activacion');
        await admin('patch', `/usuarios/${u.id}/desactivar`);
        await admin('patch', `/usuarios/${u.id}/reactivar`);
        await rechazado('activar', token);

        const segundo = await emitir(u.id, 'activacion');
        await admin('patch', `/inmobiliarias/${inmo.id}/eliminar`);
        const enBaja = await pedir(u.id, 'activacion');
        expect([enBaja.status, enBaja.body.message]).toEqual([409, 'La inmobiliaria de la cuenta está dada de baja']);
        await admin('patch', `/inmobiliarias/${inmo.id}/reactivar`);
        await rechazado('activar', segundo);
        expect((await usar('activar', await emitir(u.id, 'activacion'))).status).toBe(200);
    });

    test('un GESTOR no revoca los enlaces de un ADMINISTRADOR: 403, el enlace sigue sirviendo y no se audita', async () => {
        const otroAdmin = await cuenta('ADMINISTRADOR');
        const tecnico = await cuenta('TECNICO');
        const [delAdmin, delTecnico] = [await emitir(otroAdmin.id, 'recuperacion'), await emitir(tecnico.id, 'recuperacion')];
        const gestor = await entrar((await cuenta('GESTOR')).email);

        const res = await gestor('patch', `/usuarios/${otroAdmin.id}/enlaces/revocar`);
        expect([res.status, res.body.code]).toEqual([403, 'FORBIDDEN']);
        expect((await fila(delAdmin)).revokedAt).toBeNull();
        expect(await acciones(otroAdmin.id)).toEqual(['EMISION_ENLACE']);
        expect((await usar('recuperar', delAdmin)).status).toBe(200);

        // Control: sobre una cuenta que sí administra, el mismo pedido revoca.
        expect((await gestor('patch', `/usuarios/${tecnico.id}/enlaces/revocar`)).body.data).toEqual({ revocados: 1 });
        await rechazado('recuperar', delTecnico);
    });

    test('revocar a pedido es idempotente: sin enlaces vigentes no registra nada', async () => {
        const { id } = await cuenta('TECNICO');
        await emitir(id, 'recuperacion');
        const respuestas = [await admin('patch', `/usuarios/${id}/enlaces/revocar`), await admin('patch', `/usuarios/${id}/enlaces/revocar`)];
        expect(respuestas.map((r) => [r.status, r.body.data])).toEqual([[200, { revocados: 1 }], [200, { revocados: 0 }]]);
        expect(await acciones(id)).toEqual(['EMISION_ENLACE', 'REVOCACION_ENLACES']);
    });

    test('una cuenta que dejó de ser elegible sin pasar por la API tampoco lo puede usar', async () => {
        const { inmo, u, token } = await escenario('recuperacion');
        await prisma.inmobiliaria.update({ where: { id: inmo.id }, data: { estadoOperativo: 'ELIMINADO', fechaBaja: new Date() } });
        await rechazado('recuperar', token);
        await prisma.inmobiliaria.update({ where: { id: inmo.id }, data: { estadoOperativo: 'OPERATIVO', fechaBaja: null } });
        await prisma.user.update({ where: { id: u.id }, data: { estado: 'INACTIVO' } });
        await rechazado('recuperar', token);
        expect((await fila(token)).consumedAt).toBeNull();
    });
});

describe('seguridad', () => {
    test('un token inexistente o con otra forma responde igual que uno vencido', async () => {
        for (const token of ['A'.repeat(43), '', 'corto', 'x'.repeat(5000), `${'A'.repeat(42)}%`, 'a.b.c']) {
            await rechazado('activar', token);
            await rechazado('recuperar', token);
        }
    });

    test('ni la auditoría, ni la base, ni los logs guardan la credencial o la contraseña', async () => {
        const salida = (['log', 'warn', 'error'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined));
        try {
            const u = await cuenta('TECNICO', PENDIENTE);
            const tokens = [await emitir(u.id, 'activacion')];
            await usar('activar', tokens[0]);
            await rechazado('activar', tokens[0]);
            tokens.push(await emitir(u.id, 'recuperacion'));
            await usar('recuperar', tokens[1], 'clave-final-3');

            const auditoria = JSON.stringify(await prisma.auditoriaUsuario.findMany());
            const base = JSON.stringify([await prisma.enlaceAcceso.findMany(), await prisma.user.findMany()]);
            const logs = JSON.stringify(salida.flatMap((s) => s.mock.calls));
            for (const secreto of [...tokens, NUEVA, NUEVA.trim(), 'clave-final-3']) {
                for (const donde of [auditoria, base, logs]) expect(donde.includes(secreto)).toBe(false);
            }
            expect(auditoria).not.toMatch(/argon2|https?:|#token/);
            for (const t of tokens) expect(auditoria.includes(sha256(t))).toBe(false);
        } finally {
            salida.forEach((s) => s.mockRestore());
        }
    });

    test('si falla el registro del evento, no cambia nada y el enlace sigue sirviendo', async () => {
        const u = await cuenta('TECNICO');
        const sesion = await entrar(u.email);
        const token = await emitir(u.id, 'recuperacion');
        await prisma.$executeRawUnsafe(`ALTER TABLE "AuditoriaUsuario" ADD CONSTRAINT "prueba_falla" CHECK (false) NOT VALID`);
        const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
            expect((await usar('recuperar', token)).status).toBe(500);
            // Emitir otro tampoco revoca el que había.
            expect((await pedir(u.id, 'recuperacion')).status).toBe(500);
        } finally {
            await prisma.$executeRawUnsafe(`ALTER TABLE "AuditoriaUsuario" DROP CONSTRAINT "prueba_falla"`);
            error.mockRestore();
        }
        expect(await leer(u.id)).toEqual(u);
        expect(await acceso(sesion)).toBe(200);
        expect((await usar('recuperar', token)).status).toBe(200);
    });

    test('la base rechaza enlaces incoherentes o un segundo enlace abierto del mismo tipo', async () => {
        const u = await cuenta('TECNICO');
        const ahora = new Date();
        const crear = (tokenHash: string, extra: object = {}) => prisma.enlaceAcceso.create({
            data: { userId: u.id, tipo: 'RECUPERACION', tokenHash, createdById: adminId, createdAt: ahora, expiresAt: new Date(+ahora + HORA), ...extra },
        });
        await expect(crear('a', { expiresAt: ahora })).rejects.toThrow(/EnlaceAcceso_fechas_check/);
        await expect(crear('a', { consumedAt: ahora, revokedAt: ahora })).rejects.toThrow(/EnlaceAcceso_fechas_check/);
        await crear('a');
        await expect(crear('b')).rejects.toMatchObject({ code: 'P2002' });
        await crear('b', { revokedAt: ahora });
        await crear('c', { tipo: 'ACTIVACION' });
        await expect(crear('a', { revokedAt: ahora })).rejects.toMatchObject({ code: 'P2002' });
    });
});

test('la limpieza borra los que vencieron hace más de 30 días, usados o no, y conserva los demás y la auditoría', async () => {
    const emitidos: Record<string, string> = {};
    for (const nombre of ['usado', 'revocado', 'vencido', 'reciente', 'vigente']) {
        const { id } = await cuenta('TECNICO');
        emitidos[nombre] = await emitir(id, 'recuperacion');
        if (nombre === 'usado') await usar('recuperar', emitidos[nombre]);
        if (nombre === 'revocado') await admin('patch', `/usuarios/${id}/enlaces/revocar`);
    }
    const auditoria = await prisma.auditoriaUsuario.count();
    const plazo = 30 * MINUTO + ENLACE_RETENCION_MS;
    for (const nombre of ['usado', 'revocado', 'vencido']) await envejecer(emitidos[nombre], plazo + MINUTO);
    await envejecer(emitidos.reciente, plazo - MINUTO);

    expect(await eliminarEnlacesAntiguos()).toBe(3);

    const quedan = (await prisma.enlaceAcceso.findMany()).map((e) => e.tokenHash);
    expect(quedan.sort()).toEqual([emitidos.reciente, emitidos.vigente].map(sha256).sort());
    expect(await prisma.auditoriaUsuario.count()).toBe(auditoria);
    expect((await usar('recuperar', emitidos.vigente)).status).toBe(200);
});
