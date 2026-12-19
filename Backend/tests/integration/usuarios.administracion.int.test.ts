// Administración de cuentas y acceso (D4.1) de punta a punta: API real y PostgreSQL. La sesión de cada
// request es simulada, pero la cuenta sale de la base; las sesiones reales están en sesiones.int.test.ts.
import request from 'supertest';
import app from '../../src/app';
import { loginLimits } from '../../src/utils/loginLimits';
import { CSRF, sessionHeader, useTestWebEnv } from '../support/http';
import { crearInmobiliaria, crearLote, crearPersona, crearUsuario, prisma, resetDb } from './support/db';

useTestWebEnv({ authIdentity: 'db', env: { DATABASE_URL: process.env.TEST_DATABASE_URL } });

type Metodo = 'get' | 'post' | 'put' | 'patch';
const CLAVE = 'clave-segura-1';
const DIA = 24 * 60 * 60 * 1000;

let adminId: number;
let gestorId: number;

/** Request autenticada como ese usuario: solo viaja su id; rol e inmobiliaria salen de la base. */
const como = (id: number) => (metodo: Metodo, ruta: string, body?: object) => {
    const req = request(app)[metodo](`/api${ruta}`).set(sessionHeader(id));
    return body ? req.send(body) : req;
};
const admin = (metodo: Metodo, ruta: string, body?: object) => como(adminId)(metodo, ruta, body);
const gestor = (metodo: Metodo, ruta: string, body?: object) => como(gestorId)(metodo, ruta, body);
const login = (email: string, password = CLAVE) => request(app).post('/api/auth/login').set(CSRF).send({ email, password });

const alta = (n: string, rol: string, extra: object = {}) => ({ username: n, email: `${n}@federala.test`, rol, ...extra });
/** El recorrido real: un operador emite el enlace y el titular elige la contraseña. */
const activar = async (id: number, password = CLAVE) => {
    const { token } = (await admin('post', `/usuarios/${id}/enlaces/activacion`)).body.data;
    return request(app).post('/api/auth/activar').set(CSRF).send({ token, password });
};
const eventos = async (targetUserId?: number) =>
    (await prisma.auditoriaUsuario.findMany({ where: { targetUserId }, orderBy: { id: 'asc' } }))
        .map(({ actorId, accion, detalles }) => ({ actorId, accion, detalles }));

beforeEach(async () => {
    await resetDb();
    loginLimits.reset();
    adminId = (await crearUsuario('ADMINISTRADOR')).id;
    gestorId = (await crearUsuario('GESTOR')).id;
});

afterAll(() => prisma.$disconnect());

describe('inmobiliaria y rol de la cuenta', () => {
    test('una inmobiliaria admite varios usuarios, con el mismo nombre visible, y cada uno entra con su identidad', async () => {
        const inmo = await crearInmobiliaria();
        const a = await gestor('post', '/usuarios', { ...alta('quique', 'INMOBILIARIA', { inmobiliariaId: inmo.id }), username: 'Norte' });
        const b = await gestor('post', '/usuarios', { ...alta('maria', 'INMOBILIARIA', { inmobiliariaId: inmo.id }), username: 'Norte' });
        expect([a.status, b.status]).toEqual([201, 201]);
        for (const { body } of [a, b]) expect((await activar(body.data.usuario.id)).status).toBe(200);

        const [la, lb] = [await login('quique@federala.test'), await login('maria@federala.test')];
        expect([la.body.data.user.inmobiliariaId, lb.body.data.user.inmobiliariaId]).toEqual([inmo.id, inmo.id]);
        expect(la.body.data.user.id).not.toBe(lb.body.data.user.id);
    });

    test.each([
        ['INMOBILIARIA sin inmobiliaria', () => alta('x', 'INMOBILIARIA'), 400],
        ['TECNICO con inmobiliaria', (id: number) => alta('x', 'TECNICO', { inmobiliariaId: id }), 400],
        ['inmobiliaria inexistente', () => alta('x', 'INMOBILIARIA', { inmobiliariaId: 999999 }), 404],
    ])('alta rechazada: %s', async (_caso, cuerpo, status) => {
        const inmo = await crearInmobiliaria();
        const res = await admin('post', '/usuarios', cuerpo(inmo.id));
        expect(res.status).toBe(status);
        expect(await prisma.user.count()).toBe(2);
        expect(await eventos()).toEqual([]);
    });

    test('no se vincula a una inmobiliaria dada de baja, ni en el alta ni al reasignar', async () => {
        const baja = await crearInmobiliaria({ estadoOperativo: 'ELIMINADO', fechaBaja: new Date() });
        const inmo = await crearInmobiliaria();
        const usuario = await crearUsuario('INMOBILIARIA', { inmobiliariaId: inmo.id });

        expect((await admin('post', '/usuarios', alta('x', 'INMOBILIARIA', { inmobiliariaId: baja.id }))).status).toBe(409);
        expect((await admin('put', `/usuarios/${usuario.id}`, { inmobiliariaId: baja.id })).status).toBe(409);
        expect((await prisma.user.findUniqueOrThrow({ where: { id: usuario.id } })).inmobiliariaId).toBe(inmo.id);
        expect(await eventos()).toEqual([]);
    });

    test('la respuesta muestra si la inmobiliaria de la cuenta está dada de baja, sin cambiar su estado', async () => {
        const inmo = await crearInmobiliaria();
        const usuario = await crearUsuario('INMOBILIARIA', { inmobiliariaId: inmo.id });
        await prisma.inmobiliaria.update({ where: { id: inmo.id }, data: { estadoOperativo: 'ELIMINADO', fechaBaja: new Date() } });

        const uno = await gestor('get', `/usuarios/${usuario.id}`);
        const lista = await gestor('get', '/usuarios');
        expect(uno.body.data).toMatchObject({ estado: 'ACTIVO', inmobiliaria: { id: inmo.id, nombre: inmo.nombre, estadoOperativo: 'ELIMINADO' } });
        expect(lista.body.data.find((u: { id: number }) => u.id === usuario.id).inmobiliaria.estadoOperativo).toBe('ELIMINADO');
    });

    test('rol e inmobiliaria cambian juntos', async () => {
        const inmo = await crearInmobiliaria();
        const { id } = await crearUsuario('TECNICO');

        expect((await admin('put', `/usuarios/${id}`, { rol: 'INMOBILIARIA' })).status).toBe(400);
        expect((await admin('put', `/usuarios/${id}`, { inmobiliariaId: inmo.id })).status).toBe(400);

        const ida = await admin('put', `/usuarios/${id}`, { rol: 'INMOBILIARIA', inmobiliariaId: inmo.id });
        expect(ida.body.data.user).toMatchObject({ role: 'INMOBILIARIA', inmobiliaria: { id: inmo.id, nombre: inmo.nombre } });
        expect((await admin('put', `/usuarios/${id}`, { inmobiliariaId: null })).status).toBe(400);

        // Al dejar el rol, la cuenta se desvincula sola.
        const vuelta = await admin('put', `/usuarios/${id}`, { rol: 'TECNICO' });
        expect(vuelta.body.data.user).toMatchObject({ role: 'TECNICO', inmobiliaria: null });
        expect((await eventos(id)).map((e) => e.accion)).toEqual(['CAMBIO_ROL', 'CAMBIO_INMOBILIARIA', 'CAMBIO_ROL', 'CAMBIO_INMOBILIARIA']);
    });

    test('la base rechaza combinaciones inválidas aunque no pasen por el servicio', async () => {
        const inmo = await crearInmobiliaria();
        await expect(crearUsuario('INMOBILIARIA')).rejects.toThrow(/User_rol_inmobiliaria_check/);
        await expect(crearUsuario('GESTOR', { inmobiliariaId: inmo.id })).rejects.toThrow(/User_rol_inmobiliaria_check/);
        await expect(crearUsuario('GESTOR', { activadoAt: null })).rejects.toThrow(/User_activacion_check/);
        await expect(crearUsuario('GESTOR', { password: null })).rejects.toThrow(/User_activacion_check/);
        await expect(crearUsuario('GESTOR', { estado: 'PENDIENTE_ACTIVACION' })).rejects.toThrow(/User_activacion_check/);
        await crearUsuario('INMOBILIARIA', { inmobiliariaId: inmo.id });
        await expect(prisma.inmobiliaria.delete({ where: { id: inmo.id } })).rejects.toMatchObject({ code: 'P2003' });
    });

    test('la edición de inmobiliarias ya no vincula cuentas', async () => {
        const inmo = await crearInmobiliaria();
        expect((await admin('put', `/inmobiliarias/${inmo.id}`, { nombre: 'Otra', userId: gestorId })).status).toBe(400);
        expect((await admin('post', '/inmobiliarias', { nombre: 'Z', razonSocial: 'Z SA', userId: gestorId })).status).toBe(400);
        expect((await prisma.inmobiliaria.findUniqueOrThrow({ where: { id: inmo.id } })).nombre).toBe(inmo.nombre);
    });
});

describe('la representación comercial es de la inmobiliaria, no de la cuenta', () => {
    async function escenario() {
        const norte = await crearInmobiliaria({ nombre: 'Inmobiliaria Norte', maxPrioridadesActivas: 1 });
        const sur = await crearInmobiliaria();
        const quique = await crearUsuario('INMOBILIARIA', { username: 'Quique', inmobiliariaId: norte.id });
        const maria = await crearUsuario('INMOBILIARIA', { username: 'María', inmobiliariaId: norte.id });
        const ajeno = await crearUsuario('INMOBILIARIA', { inmobiliariaId: sur.id });
        return { norte, sur, quique, maria, ajeno };
    }

    async function reservar(usuarioId: number, inmobiliariaId: number) {
        const lote = await crearLote();
        const cliente = await crearPersona({ inmobiliariaId });
        return como(usuarioId)('post', '/reservas', {
            numero: `R-${lote.id}`, loteId: lote.id, clienteId: cliente.id, ofertaInicial: 1000,
            fechaReserva: new Date().toISOString(), fechaFinReserva: new Date(Date.now() + 10 * DIA).toISOString(),
        });
    }

    test('Quique reserva: es de Inmobiliaria Norte, María opera sobre ella y otra inmobiliaria no la ve', async () => {
        const { norte, quique, maria, ajeno } = await escenario();
        expect((await reservar(quique.id, norte.id)).status).toBe(201);
        const reserva = await prisma.reserva.findFirstOrThrow();
        expect(reserva.inmobiliariaId).toBe(norte.id);

        // Misma lista y mismo detalle para los dos, sin rastro de quién la cargó.
        const [deQuique, deMaria, deOtra] = await Promise.all([quique, maria, ajeno].map((u) => como(u.id)('get', '/reservas')));
        expect(deMaria.body.data).toEqual(deQuique.body.data);
        expect(deMaria.body.data.reservas).toHaveLength(1);
        expect(deOtra.body.data.reservas).toHaveLength(0);
        const detalle = await como(maria.id)('get', `/reservas/${reserva.id}`);
        expect(detalle.status).toBe(200);
        expect(JSON.stringify(detalle.body)).not.toMatch(/Quique|usuario\d+@/);
        expect([403, 404]).toContain((await como(ajeno.id)('get', `/reservas/${reserva.id}`)).status);

        // María contraoferta: el efector que se muestra es la inmobiliaria.
        expect((await como(maria.id)('post', `/reservas/${reserva.id}/ofertas`, { monto: 1200 })).status).toBeLessThan(300);
        const ofertas = await prisma.ofertaReserva.findMany({ where: { reservaId: reserva.id } });
        expect(ofertas.length).toBeGreaterThan(0);
        expect(new Set(ofertas.map((o) => o.nombreEfector))).toEqual(new Set(['Inmobiliaria Norte']));
    });

    test('el límite de prioridades es de la inmobiliaria: la de Quique consume el cupo de María', async () => {
        const { quique, maria } = await escenario();
        const priorizar = async (usuarioId: number) => {
            const lote = await crearLote();
            return como(usuarioId)('post', '/prioridades', {
                numero: `P-${lote.id}`, loteId: lote.id, fechaInicio: new Date().toISOString(), fechaFin: new Date(Date.now() + 5 * DIA).toISOString(),
            });
        };
        expect((await priorizar(quique.id)).status).toBe(201);
        const segunda = await priorizar(maria.id);
        expect(segunda.status).toBe(409);
        expect(segunda.body.message).toMatch(/límite de prioridades activas/);
    });

    test('reasignar o desactivar la cuenta no mueve los registros comerciales', async () => {
        const { norte, sur, quique, maria } = await escenario();
        expect((await reservar(quique.id, norte.id)).status).toBe(201);
        const antes = await prisma.reserva.findMany();

        expect((await admin('put', `/usuarios/${quique.id}`, { inmobiliariaId: sur.id })).status).toBe(200);
        expect((await como(quique.id)('get', '/reservas')).body.data.reservas).toHaveLength(0);
        expect((await admin('patch', `/usuarios/${quique.id}/desactivar`)).status).toBe(200);

        expect(await prisma.reserva.findMany()).toEqual(antes);
        expect((await como(maria.id)('get', '/reservas')).body.data.reservas).toHaveLength(1);
    });
});

describe('ciclo de vida', () => {
    test('desactivar corta login y requests; reactivar devuelve la cuenta a ACTIVO con su historial', async () => {
        const creado = await admin('post', '/usuarios', alta('tecnico', 'TECNICO'));
        const id = creado.body.data.usuario.id;
        await activar(id);
        expect((await login('tecnico@federala.test')).status).toBe(200);
        expect((await como(id)('get', '/lotes')).status).toBe(200);

        const baja = await gestor('patch', `/usuarios/${id}/desactivar`);
        expect(baja.body.data.user.estado).toBe('INACTIVO');
        expect((await como(id)('get', '/lotes')).status).toBe(401);
        const rechazado = await login('tecnico@federala.test');
        const inexistente = await login('nadie@federala.test');
        expect([rechazado.status, rechazado.body]).toEqual([inexistente.status, inexistente.body]);
        expect(rechazado.status).toBe(401);

        // El email sigue siendo de esa identidad.
        expect((await admin('post', '/usuarios', alta('tecnico', 'TECNICO'))).status).toBe(409);

        const vuelta = await gestor('patch', `/usuarios/${id}/reactivar`);
        expect(vuelta.body.data.user).toMatchObject({ id, estado: 'ACTIVO' });
        expect((await login('tecnico@federala.test')).status).toBe(200);
        expect(await eventos(id)).toEqual([
            { actorId: adminId, accion: 'CREACION', detalles: { rol: 'TECNICO', estado: 'PENDIENTE_ACTIVACION', inmobiliariaId: null } },
            { actorId: adminId, accion: 'EMISION_ENLACE', detalles: { tipo: 'ACTIVACION', enlaceId: expect.any(Number), reemplazaAnterior: false } },
            { actorId: null, accion: 'ACTIVACION', detalles: { enlaceId: expect.any(Number), emitidoPor: adminId } },
            { actorId: gestorId, accion: 'DESACTIVACION', detalles: { anterior: 'ACTIVO', nuevo: 'INACTIVO' } },
            { actorId: gestorId, accion: 'REVOCACION_SESIONES', detalles: { motivos: ['DESACTIVACION'], sesiones: 1 } },
            { actorId: gestorId, accion: 'REACTIVACION', detalles: { anterior: 'INACTIVO', nuevo: 'ACTIVO' } },
        ]);
    });

    test('una cuenta nunca activada no entra, no se activa desde la administración y vuelve a pendiente al reactivarla', async () => {
        expect((await admin('post', '/usuarios', { ...alta('nueva', 'TECNICO'), password: CLAVE })).status).toBe(400);
        const creado = await admin('post', '/usuarios', alta('nueva', 'TECNICO'));
        const { id, estado } = creado.body.data.usuario;
        expect(estado).toBe('PENDIENTE_ACTIVACION');

        expect((await login('nueva@federala.test')).status).toBe(401);
        expect((await como(id)('get', '/lotes')).status).toBe(401);
        expect((await admin('put', `/usuarios/${id}`, { password: CLAVE })).status).toBe(400);
        expect((await admin('put', `/usuarios/${id}`, { estado: 'ACTIVO' })).status).toBe(400);
        expect((await admin('patch', `/usuarios/${id}/reactivar`)).status).toBe(409);

        expect((await admin('patch', `/usuarios/${id}/desactivar`)).status).toBe(200);
        const vuelta = await admin('patch', `/usuarios/${id}/reactivar`);
        expect(vuelta.body.data.user.estado).toBe('PENDIENTE_ACTIVACION');
        expect((await login('nueva@federala.test')).status).toBe(401);
    });

    test('la baja de la inmobiliaria corta el acceso sin tocar los estados; al reactivarla, el inactivo sigue inactivo', async () => {
        const inmo = await crearInmobiliaria();
        const activo = await crearUsuario('INMOBILIARIA', { inmobiliariaId: inmo.id });
        const inactivo = await crearUsuario('INMOBILIARIA', { inmobiliariaId: inmo.id, estado: 'INACTIVO' });
        const cuentas = () => prisma.user.findMany({ where: { inmobiliariaId: inmo.id }, orderBy: { id: 'asc' } });
        const accesos = async () => [(await como(activo.id)('get', '/lotes')).status, (await como(inactivo.id)('get', '/lotes')).status];
        const antes = await cuentas();
        expect(await accesos()).toEqual([200, 401]);

        expect((await gestor('patch', `/inmobiliarias/${inmo.id}/eliminar`)).status).toBe(200);
        expect(await accesos()).toEqual([401, 401]);
        expect(await cuentas()).toEqual(antes);
        // Conservar la asociación es válido: otros datos de la cuenta se pueden editar.
        expect((await gestor('put', `/usuarios/${activo.id}`, { username: 'Renombrado' })).status).toBe(200);

        expect((await gestor('patch', `/inmobiliarias/${inmo.id}/reactivar`)).status).toBe(200);
        expect(await accesos()).toEqual([200, 401]);
    });
});

describe('último administrador', () => {
    test('no se desactiva ni se degrada; los administradores pendientes o inactivos no cuentan', async () => {
        await crearUsuario('ADMINISTRADOR', { estado: 'INACTIVO' });
        await crearUsuario('ADMINISTRADOR', { estado: 'PENDIENTE_ACTIVACION', activadoAt: null, password: null });

        const baja = await admin('patch', `/usuarios/${adminId}/desactivar`);
        expect([baja.status, baja.body.code]).toEqual([409, 'CONFLICT']);
        expect((await admin('put', `/usuarios/${adminId}`, { rol: 'GESTOR' })).status).toBe(409);
        expect(await eventos()).toEqual([]);

        // Editar otros datos del último administrador sí se puede; con otro operativo, también darlo de baja.
        expect((await admin('put', `/usuarios/${adminId}`, { username: 'Admin', rol: 'ADMINISTRADOR' })).status).toBe(200);
        await crearUsuario('ADMINISTRADOR');
        expect((await admin('patch', `/usuarios/${adminId}/desactivar`)).status).toBe(200);
    });
});

describe('respuestas y auditoría', () => {
    test('ninguna respuesta de usuarios ni el login exponen contraseña, hash o datos internos', async () => {
        const creado = await admin('post', '/usuarios', alta('tecnico', 'TECNICO'));
        const id = creado.body.data.usuario.id;
        const activada = await activar(id);
        const { password: hash } = await prisma.user.findUniqueOrThrow({ where: { id } });
        const respuestas = [
            creado, activada, await gestor('get', '/usuarios'), await gestor('get', `/usuarios/${id}`),
            await admin('put', `/usuarios/${id}`, { username: 'otro' }), await admin('patch', `/usuarios/${id}/desactivar`),
            await admin('patch', `/usuarios/${id}/reactivar`), await login('tecnico@federala.test'),
        ];
        for (const r of respuestas) {
            expect(r.status).toBeLessThan(300);
            expect(r.text).not.toMatch(/password|activadoAt|argon2/);
            expect(r.text.includes(hash!)).toBe(false);
        }
        expect(Object.keys(respuestas[2].body.data[0]).sort()).toEqual(['createdAt', 'email', 'estado', 'id', 'inmobiliaria', 'role', 'username']);
        for (const u of respuestas[2].body.data) {
            if (u.inmobiliaria) expect(Object.keys(u.inmobiliaria).sort()).toEqual(['estadoOperativo', 'id', 'nombre']);
        }
        expect(JSON.stringify(await prisma.auditoriaUsuario.findMany())).not.toMatch(/clave|argon2/);
    });

    test('email, rol e inmobiliaria quedan con valor anterior y nuevo', async () => {
        const [a, b] = [await crearInmobiliaria(), await crearInmobiliaria()];
        const u = await crearUsuario('INMOBILIARIA', { inmobiliariaId: a.id });
        await gestor('put', `/usuarios/${u.id}`, { email: ' NUEVO@federala.test ', inmobiliariaId: b.id, username: 'Otro' });
        expect(await eventos(u.id)).toEqual([
            { actorId: gestorId, accion: 'CAMBIO_EMAIL', detalles: { anterior: u.email, nuevo: 'nuevo@federala.test' } },
            { actorId: gestorId, accion: 'CAMBIO_INMOBILIARIA', detalles: { anterior: a.id, nuevo: b.id } },
        ]);
    });

    test('si falla el registro del evento, la modificación se revierte', async () => {
        const { id } = await crearUsuario('TECNICO');
        await prisma.$executeRawUnsafe(`ALTER TABLE "AuditoriaUsuario" ADD CONSTRAINT "prueba_falla" CHECK (false) NOT VALID`);
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        try {
            expect((await admin('patch', `/usuarios/${id}/desactivar`)).status).toBe(500);
        } finally {
            await prisma.$executeRawUnsafe(`ALTER TABLE "AuditoriaUsuario" DROP CONSTRAINT "prueba_falla"`);
            jest.restoreAllMocks();
        }
        expect((await prisma.user.findUniqueOrThrow({ where: { id } })).estado).toBe('ACTIVO');
        expect(await eventos()).toEqual([]);
    });
});
