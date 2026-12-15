// Carreras entre el inicio de sesión y los cambios que deben cerrar sesiones (D4.2A). PostgreSQL real y
// services reales, sin sleeps: cada orden se fuerza con una pausa o con un lock. El invariante es uno
// solo: confirmado el cambio, no queda ninguna sesión vigente creada con las credenciales anteriores.
jest.mock('../../src/config/prisma', () => {
    const real = jest.requireActual('../../src/config/prisma').default;
    return { __esModule: true, default: jest.requireActual('./support/pausa').envolver(real) };
});

import { login } from '../../src/services/auth.service';
import { consumirEnlace } from '../../src/services/enlaceAcceso.service';
import { eliminarInmobiliaria } from '../../src/services/inmobiliaria.service';
import { hashPassword } from '../../src/services/password.service';
import { revocarSesion, validarSesion } from '../../src/services/sesion.service';
import { desactivarUsuario, emitirEnlace, reactivarUsuario, updateUser } from '../../src/services/usuario.service';
import { crearInmobiliaria, crearUsuario, esperarBloqueados, prisma, resetDb, resultado } from './support/db';
import { desarmarPausa, pausarDespuesDe } from './support/pausa';

const CLAVE = 'clave-segura-1';
const MINUTO = 60 * 1000;
let hash: string;
let logs: jest.SpyInstance[];

beforeAll(async () => { hash = await hashPassword(CLAVE); });
beforeEach(async () => {
    await resetDb();
    logs = (['log', 'warn'] as const).map((m) => jest.spyOn(console, m).mockImplementation(() => undefined));
});
afterEach(() => {
    desarmarPausa();
    logs.forEach((l) => l.mockRestore());
});
afterAll(() => prisma.$disconnect());

async function escenario() {
    const admin = await crearUsuario('ADMINISTRADOR');
    const inmo = await crearInmobiliaria();
    const otra = await crearInmobiliaria();
    const u = await crearUsuario('INMOBILIARIA', { password: hash, inmobiliariaId: inmo.id });
    const { token } = await emitirEnlace(u.id, 'RECUPERACION', admin);
    return { admin, inmo, otra, u, token };
}
type Escenario = Awaited<ReturnType<typeof escenario>>;

const CAMBIOS: Array<[string, (e: Escenario) => Promise<unknown>]> = [
    ['desactivar la cuenta', ({ u, admin }) => desactivarUsuario(u.id, admin)],
    ['recuperar la cuenta con un enlace', async ({ token }) => expect(await consumirEnlace('RECUPERACION', token, 'clave-nueva-1')).toBe(true)],
    ['cambiar el email', ({ u, admin }) => updateUser(u.id, { email: 'nuevo@federala.test' }, admin)],
    ['cambiar el rol', ({ u, admin }) => updateUser(u.id, { rol: 'TECNICO' }, admin)],
    ['cambiar la inmobiliaria', ({ u, otra, admin }) => updateUser(u.id, { inmobiliariaId: otra.id }, admin)],
    ['dar de baja la inmobiliaria', ({ inmo, admin }) => eliminarInmobiliaria(inmo.id, admin)],
];
const abiertas = (userId: number) => prisma.sesion.count({ where: { userId, revokedAt: null } });

describe('el cambio confirma mientras el login verifica la contraseña', () => {
    test.each(CAMBIOS)('%s → el login se rechaza y no queda sesión', async (_nombre, cambiar) => {
        const e = await escenario();
        // El login leyó la cuenta con sus datos anteriores y queda detenido antes de crear la sesión.
        const pausa = pausarDespuesDe({ modelo: 'user', metodos: ['findUnique'], coincide: (a) => a.where.email === e.u.email });
        const intento = resultado(login({ email: e.u.email, password: CLAVE }));
        await pausa.pausada;
        await cambiar(e);
        pausa.continuar();

        expect(await intento).toMatchObject({ ok: false, error: { statusCode: 401, message: 'Credenciales inválidas' } });
        expect(await prisma.sesion.count()).toBe(0);
    });
});

describe('el login confirma primero', () => {
    test.each(CAMBIOS)('%s espera al login y cierra también la sesión recién creada', async (_nombre, cambiar) => {
        const e = await escenario();
        const pausa = pausarDespuesDe({ modelo: 'sesion', metodos: ['create'] });
        const intento = resultado(login({ email: e.u.email, password: CLAVE }));
        await pausa.pausada; // sesión insertada, transacción del login todavía abierta
        const cambio = resultado(cambiar(e));
        await esperarBloqueados(1);
        pausa.continuar();

        const entro = await intento;
        expect(entro.ok).toBe(true);
        expect((await cambio).ok).toBe(true);
        expect(await abiertas(e.u.id)).toBe(0);
        if (entro.ok) expect(await validarSesion(entro.value.credencial)).toBeNull();
    });
});

test('un cambio que se revierte no cierra sesiones ni rechaza el login', async () => {
    const e = await escenario();
    const { credencial } = await login({ email: e.u.email, password: CLAVE });
    // Email ya usado: 409 después de haber leído la cuenta.
    await expect(updateUser(e.u.id, { email: e.admin.email, rol: 'GESTOR', inmobiliariaId: null }, e.admin)).rejects.toMatchObject({ statusCode: 409 });
    expect(await validarSesion(credencial)).not.toBeNull();
    expect((await login({ email: e.u.email, password: CLAVE })).credencial).not.toBe('');
});

test('logins simultáneos de la misma cuenta: cada uno obtiene su sesión', async () => {
    const { u } = await escenario();
    const credenciales = (await Promise.all(Array.from({ length: 6 }, () => login({ email: u.email, password: CLAVE })))).map((r) => r.credencial);
    expect(new Set(credenciales).size).toBe(6);
    expect(await abiertas(u.id)).toBe(6);
});

test('renovar la actividad no recupera una sesión revocada mientras se validaba', async () => {
    const { u } = await escenario();
    const { credencial } = await login({ email: u.email, password: CLAVE });
    const antes = new Date(Date.now() - 5 * MINUTO);
    await prisma.sesion.updateMany({ data: { lastActivityAt: antes } });

    const pausa = pausarDespuesDe({ modelo: 'sesion', metodos: ['findUnique'] });
    const enCurso = validarSesion(credencial); // ya la leyó vigente
    await pausa.pausada;
    await revocarSesion(credencial);
    pausa.continuar();
    await enCurso;

    const sesion = await prisma.sesion.findFirstOrThrow();
    expect(sesion.revokedAt).not.toBeNull();
    expect(sesion.lastActivityAt).toEqual(antes);
    expect(await validarSesion(credencial)).toBeNull();
});

test('desactivar y reactivar a la vez que otra sesión inicia: las anteriores siguen cerradas', async () => {
    const { u, admin } = await escenario();
    const { credencial: anterior } = await login({ email: u.email, password: CLAVE });
    await desactivarUsuario(u.id, admin);
    await Promise.all([reactivarUsuario(u.id, admin), resultado(login({ email: u.email, password: CLAVE }))]);
    expect(await validarSesion(anterior)).toBeNull();
    const { credencial: nueva } = await login({ email: u.email, password: CLAVE });
    expect(await validarSesion(nueva)).not.toBeNull();
});
