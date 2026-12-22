// Carreras del cambio de la propia contraseña (D4.3C). PostgreSQL real y services reales, sin sleeps: cada
// orden se fuerza con una pausa o con un lock, como en enlaces.concurrencia y sesiones.concurrencia.
jest.mock('../../src/config/prisma', () => {
    const real = jest.requireActual('../../src/config/prisma').default;
    return { __esModule: true, default: jest.requireActual('./support/pausa').envolver(real) };
});

import { login } from '../../src/services/auth.service';
import { cambiarPassword, type ResultadoCambioPassword } from '../../src/services/cuenta.service';
import { consumirEnlace } from '../../src/services/enlaceAcceso.service';
import { hashPassword, verificarPassword } from '../../src/services/password.service';
import * as sesionService from '../../src/services/sesion.service';
import { crearSesion, revocarSesion, validarSesion } from '../../src/services/sesion.service';
import { desactivarUsuario, emitirEnlace } from '../../src/services/usuario.service';
import { crearUsuario, esperarBloqueados, prisma, resetDb, resultado, retenerLock } from './support/db';
import { desarmarPausa, pausarDespuesDe } from './support/pausa';

const ACTUAL = 'clave-actual-1';
const NUEVA = 'clave-nueva-del-titular';
const RECUPERADA = 'clave-de-la-recuperacion';
let hash: string;

beforeAll(async () => { hash = await hashPassword(ACTUAL); });
beforeEach(() => resetDb());
afterEach(() => {
    desarmarPausa();
    jest.restoreAllMocks();
});
afterAll(() => prisma.$disconnect());

async function escenario() {
    const admin = await crearUsuario('ADMINISTRADOR');
    const u = await crearUsuario('TECNICO', { password: hash });
    const sesion = await prisma.$transaction((tx) => crearSesion(tx, u.id));
    return { admin, u, sesion };
}
type Escenario = Awaited<ReturnType<typeof escenario>>;

const leer = (id: number) => prisma.user.findUniqueOrThrow({ where: { id } });
const acciones = async (id: number) =>
    (await prisma.auditoriaUsuario.findMany({ where: { targetUserId: id }, orderBy: { id: 'asc' } })).map((e) => e.accion);
const cambiar = ({ u, sesion }: Pick<Escenario, 'u' | 'sesion'>, passwordNueva = NUEVA, passwordActual = ACTUAL) =>
    cambiarPassword(u.id, sesion, { passwordActual, passwordNueva });

/** Cambio que ya verificó la contraseña leída y quedó detenido antes de su transacción. */
async function cambioDetenidoAntes(e: Escenario) {
    const pausa = pausarDespuesDe({ modelo: 'user', metodos: ['findUnique'] });
    const enCurso = resultado(cambiar(e));
    await pausa.pausada;
    return { enCurso, continuar: pausa.continuar };
}
/** Cambio con la cuenta bloqueada y la sesión ya comprobada, todavía sin escribir. */
async function cambioDetenidoDentro(e: Escenario) {
    // idSesionVigente: la última comprobación antes de escribir.
    const pausa = pausarDespuesDe({ modelo: 'sesion', metodos: ['findFirst'] });
    const enCurso = resultado(cambiar(e));
    await pausa.pausada;
    return { enCurso, continuar: pausa.continuar };
}
const cambiada = (r: { ok: boolean; value?: ResultadoCambioPassword }) => expect(r).toEqual({ ok: true, value: 'CAMBIADA' });
const sinEfectos = async (e: Escenario) => {
    expect((await leer(e.u.id)).password).toBe(hash);
    expect(await acciones(e.u.id)).not.toContain('CAMBIO_PASSWORD');
};

describe('con un inicio de sesión que usa la contraseña anterior', () => {
    test('el cambio confirma primero → el login se rechaza', async () => {
        const e = await escenario();
        const pausa = pausarDespuesDe({ modelo: 'user', metodos: ['findUnique'], coincide: (a) => a.where.email !== undefined });
        const enCurso = resultado(login({ email: e.u.email, password: ACTUAL }));
        await pausa.pausada; // el login ya leyó el hash anterior
        expect(await cambiar(e)).toBe('CAMBIADA');
        pausa.continuar();

        expect(await enCurso).toMatchObject({ ok: false, error: { statusCode: 401 } });
        expect(await prisma.sesion.count({ where: { userId: e.u.id, revokedAt: null } })).toBe(0);
    });

    test('el login confirma primero → el cambio espera y cierra también esa sesión nueva', async () => {
        const e = await escenario();
        // Login con la cuenta ya retenida (FOR SHARE), antes de crear su sesión.
        const pausa = pausarDespuesDe({ modelo: 'user', metodos: ['findUnique'], coincide: (a) => a.where.id !== undefined });
        const enCurso = resultado(login({ email: e.u.email, password: ACTUAL }));
        await pausa.pausada;
        const cambio = resultado(cambiar(e));
        await esperarBloqueados(1);
        pausa.continuar();

        const entro = await enCurso;
        expect(entro.ok).toBe(true);
        cambiada(await cambio);
        expect(await validarSesion((entro as { value: { credencial: string } }).value.credencial)).toBeNull();
        expect(await verificarPassword(NUEVA, (await leer(e.u.id)).password)).toBe(true);
    });
});

test('dos cambios simultáneos desde dos sesiones: se aplica uno y el otro encuentra su sesión cerrada', async () => {
    const e = await escenario();
    const otra = { u: e.u, sesion: await prisma.$transaction((tx) => crearSesion(tx, e.u.id)) };
    const fila = retenerLock((tx) => tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${e.u.id} FOR UPDATE`);
    await fila.tomado;
    const claves = ['clave-de-la-primera', 'clave-de-la-segunda'];
    const cambios = [cambiar(e, claves[0]), cambiar(otra, claves[1])];
    await esperarBloqueados(2); // los dos ya verificaron la contraseña anterior
    fila.liberar();
    await fila.terminado;

    const resultados = await Promise.all(cambios);
    expect([...resultados].sort()).toEqual(['CAMBIADA', 'SESION_INVALIDA']);
    expect(await verificarPassword(claves[resultados.indexOf('CAMBIADA')], (await leer(e.u.id)).password)).toBe(true);
    expect((await acciones(e.u.id)).filter((a) => a === 'CAMBIO_PASSWORD')).toHaveLength(1);
});

describe('con una recuperación de la misma cuenta', () => {
    test('la recuperación confirma primero → el cambio no escribe (su sesión se cerró)', async () => {
        const e = await escenario();
        const { token } = await emitirEnlace(e.u.id, 'RECUPERACION', e.admin);
        const cambio = await cambioDetenidoAntes(e);
        expect(await consumirEnlace('RECUPERACION', token, RECUPERADA)).toBe(true);
        cambio.continuar();

        expect(await cambio.enCurso).toEqual({ ok: true, value: 'SESION_INVALIDA' });
        expect(await verificarPassword(RECUPERADA, (await leer(e.u.id)).password)).toBe(true);
        expect(await acciones(e.u.id)).not.toContain('CAMBIO_PASSWORD');
    });

    test('el cambio confirma primero → el enlace queda revocado y la recuperación se rechaza', async () => {
        const e = await escenario();
        const { token } = await emitirEnlace(e.u.id, 'RECUPERACION', e.admin);
        const pausa = pausarDespuesDe({ modelo: 'enlaceAcceso', metodos: ['findUnique'] });
        const uso = resultado(consumirEnlace('RECUPERACION', token, RECUPERADA));
        await pausa.pausada; // la recuperación ya dio el enlace por vigente
        expect(await cambiar(e)).toBe('CAMBIADA');
        pausa.continuar();

        expect(await uso).toEqual({ ok: true, value: false });
        expect(await verificarPassword(NUEVA, (await leer(e.u.id)).password)).toBe(true);
    });

    test('el cambio tiene la cuenta bloqueada → la recuperación espera y encuentra el enlace revocado', async () => {
        const e = await escenario();
        const { token } = await emitirEnlace(e.u.id, 'RECUPERACION', e.admin);
        const cambio = await cambioDetenidoDentro(e);
        const uso = resultado(consumirEnlace('RECUPERACION', token, RECUPERADA));
        await esperarBloqueados(1);
        cambio.continuar();

        cambiada(await cambio.enCurso);
        expect(await uso).toEqual({ ok: true, value: false });
        expect(await verificarPassword(NUEVA, (await leer(e.u.id)).password)).toBe(true);
    });
});

describe('con una desactivación administrativa', () => {
    test('la desactivación confirma primero → el cambio no escribe', async () => {
        const e = await escenario();
        const cambio = await cambioDetenidoAntes(e);
        await desactivarUsuario(e.u.id, e.admin);
        cambio.continuar();

        expect(await cambio.enCurso).toEqual({ ok: true, value: 'SESION_INVALIDA' });
        await sinEfectos(e);
        expect((await leer(e.u.id)).estado).toBe('INACTIVO');
    });

    test('el cambio tiene la cuenta bloqueada → la desactivación espera y se aplica después', async () => {
        const e = await escenario();
        const cambio = await cambioDetenidoDentro(e);
        const desactivacion = resultado(desactivarUsuario(e.u.id, e.admin));
        await esperarBloqueados(1);
        cambio.continuar();

        cambiada(await cambio.enCurso);
        expect((await desactivacion).ok).toBe(true);
        const final = await leer(e.u.id);
        expect([final.estado, await verificarPassword(NUEVA, final.password)]).toEqual(['INACTIVO', true]);
    });
});

test('la sesión se cierra durante la operación (logout en otra pestaña) → el cambio no escribe', async () => {
    const e = await escenario();
    const cambio = await cambioDetenidoAntes(e);
    await revocarSesion(e.sesion);
    cambio.continuar();

    expect(await cambio.enCurso).toEqual({ ok: true, value: 'SESION_INVALIDA' });
    await sinEfectos(e);
});

test('si la contraseña guardada cambia sin cerrar la sesión, responde conflicto y no escribe', async () => {
    const e = await escenario();
    const cambio = await cambioDetenidoAntes(e);
    // Fuera de las operaciones de la API, que siempre cierran las sesiones al cambiarla (por ejemplo, SQL manual).
    const otroHash = await hashPassword('fijada-por-fuera-de-la-api');
    await prisma.user.update({ where: { id: e.u.id }, data: { password: otroHash } });
    cambio.continuar();

    expect(await cambio.enCurso).toEqual({ ok: true, value: 'CONFLICTO' });
    expect((await leer(e.u.id)).password).toBe(otroHash);
    expect(await acciones(e.u.id)).not.toContain('CAMBIO_PASSWORD');
});

test('si falla la transacción no queda ninguna escritura parcial', async () => {
    const e = await escenario();
    await emitirEnlace(e.u.id, 'RECUPERACION', e.admin);
    jest.spyOn(sesionService, 'revocarSesionesDeUsuario').mockRejectedValueOnce(new Error('falla simulada'));

    expect(await resultado(cambiar(e))).toMatchObject({ ok: false, error: { message: 'falla simulada' } });
    await sinEfectos(e);
    expect(await acciones(e.u.id)).not.toContain('REVOCACION_ENLACES');
    expect(await prisma.enlaceAcceso.count({ where: { userId: e.u.id, revokedAt: null } })).toBe(1);
    expect(await validarSesion(e.sesion)).not.toBeNull();
});
