// Carreras del cierre de sesiones propias (D4.3C). PostgreSQL real y services reales, sin sleeps: cada orden
// se fuerza con una pausa dentro de la transacción de una de las partes, como en cuenta.concurrencia.
jest.mock('../../src/config/prisma', () => {
    const real = jest.requireActual('../../src/config/prisma').default;
    return { __esModule: true, default: jest.requireActual('./support/pausa').envolver(real) };
});

import * as auditoria from '../../src/services/auditoriaUsuario.service';
import { login } from '../../src/services/auth.service';
import { cambiarPassword, revocarOtrasSesiones, revocarSesionPropia } from '../../src/services/cuenta.service';
import { consumirEnlace } from '../../src/services/enlaceAcceso.service';
import { hashPassword, verificarPassword } from '../../src/services/password.service';
import { crearSesion, revocarSesion, validarSesion } from '../../src/services/sesion.service';
import { emitirEnlace } from '../../src/services/usuario.service';
import { crearUsuario, esperarBloqueados, prisma, resetDb, resultado } from './support/db';
import { desarmarPausa, pausarDespuesDe } from './support/pausa';

const CLAVE = 'clave-actual-1';
let hash: string;

beforeAll(async () => { hash = await hashPassword(CLAVE); });
beforeEach(() => resetDb());
afterEach(() => {
    desarmarPausa();
    jest.restoreAllMocks();
});
afterAll(() => prisma.$disconnect());

/** Una cuenta con la sesión desde la que opera su titular y dos más. */
async function escenario() {
    const admin = await crearUsuario('ADMINISTRADOR');
    const u = await crearUsuario('TECNICO', { password: hash });
    const nueva = () => prisma.$transaction((tx) => crearSesion(tx, u.id));
    return { admin, u, cuenta: { id: u.id, inmobiliariaId: null }, actual: await nueva(), otras: [await nueva(), await nueva()] };
}
type Escenario = Awaited<ReturnType<typeof escenario>>;

const vale = async (credencial: string) => (await validarSesion(credencial, { renovarActividad: false })) !== null;
const vigentes = async (credenciales: string[]) => Promise.all(credenciales.map(vale));
const revocaciones = async (userId: number) =>
    (await prisma.auditoriaUsuario.findMany({ where: { targetUserId: userId, accion: 'REVOCACION_SESIONES' }, orderBy: { id: 'asc' } }))
        .map((e) => e.detalles);

/** "Cerrar las demás" con la cuenta bloqueada y la sesión del pedido ya comprobada, todavía sin escribir. */
async function cierreDetenidoDentro(e: Escenario, credencial = e.actual) {
    const pausa = pausarDespuesDe({ modelo: 'sesion', metodos: ['findFirst'], coincide: (a) => a.where.tokenHash !== undefined });
    const enCurso = resultado(revocarOtrasSesiones(e.cuenta, credencial));
    await pausa.pausada;
    return { enCurso, continuar: pausa.continuar };
}

describe('"cerrar las demás" con un inicio de sesión', () => {
    test('el login confirma primero → su sesión también se cierra', async () => {
        const e = await escenario();
        const pausa = pausarDespuesDe({ modelo: 'sesion', metodos: ['create'] });
        const entrada = resultado(login({ email: e.u.email, password: CLAVE }));
        await pausa.pausada; // el login creó la sesión y retiene la cuenta (FOR SHARE)
        const cierre = resultado(revocarOtrasSesiones(e.cuenta, e.actual));
        await esperarBloqueados(1);
        pausa.continuar();

        const r = await entrada;
        expect(r.ok).toBe(true);
        expect(await cierre).toEqual({ ok: true, value: 3 });
        expect(await vigentes([e.actual, (r as { value: { credencial: string } }).value.credencial])).toEqual([true, false]);
    });

    test('"cerrar las demás" confirma primero → el login espera y su sesión queda abierta', async () => {
        const e = await escenario();
        const cierre = await cierreDetenidoDentro(e);
        const entrada = resultado(login({ email: e.u.email, password: CLAVE }));
        await esperarBloqueados(1);
        cierre.continuar();

        expect(await cierre.enCurso).toEqual({ ok: true, value: 2 });
        const r = await entrada;
        expect(r.ok).toBe(true);
        expect(await vigentes([e.actual, ...e.otras, (r as { value: { credencial: string } }).value.credencial]))
            .toEqual([true, false, false, true]);
    });
});

describe('con un cambio de contraseña desde otra sesión', () => {
    const NUEVA = 'clave-nueva-del-titular';

    test('el cambio confirma primero → "cerrar las demás" responde SESION_INVALIDA sin escribir', async () => {
        const e = await escenario();
        const pausa = pausarDespuesDe({ modelo: 'user', metodos: ['update'] });
        const cambio = resultado(cambiarPassword(e.u.id, e.otras[0], { passwordActual: CLAVE, passwordNueva: NUEVA }));
        await pausa.pausada; // la contraseña ya está escrita y la cuenta, bloqueada
        const cierre = resultado(revocarOtrasSesiones(e.cuenta, e.actual));
        await esperarBloqueados(1);
        pausa.continuar();

        expect(await cambio).toEqual({ ok: true, value: 'CAMBIADA' });
        expect(await cierre).toEqual({ ok: true, value: 'SESION_INVALIDA' });
        expect(await revocaciones(e.u.id)).toEqual([{ motivos: ['CAMBIO_PASSWORD'], sesiones: 3 }]);
    });

    test('"cerrar las demás" confirma primero → cierra la sesión del cambio, que no escribe', async () => {
        const e = await escenario();
        const cierre = await cierreDetenidoDentro(e);
        const cambio = resultado(cambiarPassword(e.u.id, e.otras[0], { passwordActual: CLAVE, passwordNueva: NUEVA }));
        await esperarBloqueados(1);
        cierre.continuar();

        expect(await cierre.enCurso).toEqual({ ok: true, value: 2 });
        expect(await cambio).toEqual({ ok: true, value: 'SESION_INVALIDA' });
        expect(await verificarPassword(CLAVE, (await prisma.user.findUniqueOrThrow({ where: { id: e.u.id } })).password)).toBe(true);
        expect(await vale(e.actual)).toBe(true);
    });
});

describe('con una recuperación de la misma cuenta', () => {
    const RECUPERADA = 'clave-de-la-recuperacion';

    test('la recuperación confirma primero → "cerrar las demás" responde SESION_INVALIDA', async () => {
        const e = await escenario();
        const { token } = await emitirEnlace(e.u.id, 'RECUPERACION', e.admin);
        const pausa = pausarDespuesDe({ modelo: 'enlaceAcceso', metodos: ['updateMany'] });
        const uso = resultado(consumirEnlace('RECUPERACION', token, RECUPERADA));
        await pausa.pausada; // el enlace ya se marcó usado, con la cuenta bloqueada
        const cierre = resultado(revocarOtrasSesiones(e.cuenta, e.actual));
        await esperarBloqueados(1);
        pausa.continuar();

        expect(await uso).toEqual({ ok: true, value: true });
        expect(await cierre).toEqual({ ok: true, value: 'SESION_INVALIDA' });
        expect(await revocaciones(e.u.id)).toEqual([{ motivos: ['RECUPERACION'], sesiones: 3 }]);
    });

    test('"cerrar las demás" confirma primero → la recuperación se aplica después y cierra también la actual', async () => {
        const e = await escenario();
        const { token } = await emitirEnlace(e.u.id, 'RECUPERACION', e.admin);
        const cierre = await cierreDetenidoDentro(e);
        const uso = resultado(consumirEnlace('RECUPERACION', token, RECUPERADA));
        await esperarBloqueados(1);
        cierre.continuar();

        expect(await cierre.enCurso).toEqual({ ok: true, value: 2 });
        expect(await uso).toEqual({ ok: true, value: true });
        expect(await vigentes([e.actual, ...e.otras])).toEqual([false, false, false]);
        expect(await revocaciones(e.u.id)).toEqual([
            { motivos: ['CIERRE_OTRAS_POR_TITULAR'], sesiones: 2 },
            { motivos: ['RECUPERACION'], sesiones: 1 },
        ]);
    });
});

describe('con un logout', () => {
    test('de la sesión a cerrar, mientras se procesa → revocada: false y sin auditoría', async () => {
        const e = await escenario();
        const destino = await prisma.sesion.findFirstOrThrow({ where: { userId: e.u.id }, orderBy: { id: 'desc' } });
        // Después de comprobar que la sesión es de la cuenta y antes de cerrarla.
        const pausa = pausarDespuesDe({ modelo: 'sesion', metodos: ['findFirst'], coincide: (a) => a.where.id !== undefined });
        const cierre = resultado(revocarSesionPropia(e.cuenta, e.actual, destino.id));
        await pausa.pausada;
        await revocarSesion(e.otras[1]); // el logout no espera el lock de la cuenta
        pausa.continuar();

        expect(await cierre).toEqual({ ok: true, value: 'YA_CERRADA' });
        expect(await revocaciones(e.u.id)).toEqual([]);
    });

    test('de la sesión del pedido, después de comprobarla → cierra las demás igual; el logout queda después', async () => {
        const e = await escenario();
        const cierre = await cierreDetenidoDentro(e);
        await revocarSesion(e.actual);
        cierre.continuar();

        expect(await cierre.enCurso).toEqual({ ok: true, value: 2 });
        expect(await vigentes([e.actual, ...e.otras])).toEqual([false, false, false]);
    });
});

describe('desde dos sesiones de la misma cuenta', () => {
    test('dos "cerrar las demás" simultáneos: el primero cierra la sesión del segundo, que no escribe', async () => {
        const e = await escenario();
        const primero = await cierreDetenidoDentro(e);
        const segundo = resultado(revocarOtrasSesiones(e.cuenta, e.otras[0]));
        await esperarBloqueados(1);
        primero.continuar();

        expect(await primero.enCurso).toEqual({ ok: true, value: 2 });
        expect(await segundo).toEqual({ ok: true, value: 'SESION_INVALIDA' });
        expect(await revocaciones(e.u.id)).toEqual([{ motivos: ['CIERRE_OTRAS_POR_TITULAR'], sesiones: 2 }]);
    });

    test('dos cierres de la misma sesión: uno la cierra y audita; el otro responde YA_CERRADA', async () => {
        const e = await escenario();
        const destino = await prisma.sesion.findFirstOrThrow({ where: { userId: e.u.id }, orderBy: { id: 'desc' } });
        const pausa = pausarDespuesDe({ modelo: 'sesion', metodos: ['findFirst'], coincide: (a) => a.where.id !== undefined });
        const primero = resultado(revocarSesionPropia(e.cuenta, e.actual, destino.id));
        await pausa.pausada;
        const segundo = resultado(revocarSesionPropia(e.cuenta, e.otras[0], destino.id));
        await esperarBloqueados(1);
        pausa.continuar();

        expect([await primero, await segundo]).toEqual([{ ok: true, value: 'REVOCADA' }, { ok: true, value: 'YA_CERRADA' }]);
        expect(await revocaciones(e.u.id)).toEqual([{ motivos: ['CIERRE_POR_TITULAR'], sesiones: 1 }]);
    });
});

test('si falla la auditoría, no se cierra ninguna sesión', async () => {
    const e = await escenario();
    jest.spyOn(auditoria, 'registrarEvento').mockRejectedValueOnce(new Error('falla simulada'));

    expect((await resultado(revocarOtrasSesiones(e.cuenta, e.actual))).ok).toBe(false);
    expect((await resultado(revocarSesionPropia(e.cuenta, e.actual, (await prisma.sesion.findFirstOrThrow({ where: { userId: e.u.id }, orderBy: { id: 'desc' } })).id))))
        .toEqual({ ok: true, value: 'REVOCADA' });
    // El primer intento no dejó nada: el segundo cerró la sesión y quedó un solo evento.
    expect(await vigentes([e.actual, ...e.otras])).toEqual([true, true, false]);
    expect(await revocaciones(e.u.id)).toEqual([{ motivos: ['CIERRE_POR_TITULAR'], sesiones: 1 }]);
});
