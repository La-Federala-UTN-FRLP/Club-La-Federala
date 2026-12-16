// Carreras de los enlaces de acceso (D4.3A). PostgreSQL real y services reales, sin sleeps: cada orden se
// fuerza con una pausa o con un lock. La carrera del login con la recuperación está en
// sesiones.concurrencia.int.test.ts, junto con los demás cambios que cierran sesiones.
jest.mock('../../src/config/prisma', () => {
    const real = jest.requireActual('../../src/config/prisma').default;
    return { __esModule: true, default: jest.requireActual('./support/pausa').envolver(real) };
});

import { consumirEnlace } from '../../src/services/enlaceAcceso.service';
import { eliminarInmobiliaria } from '../../src/services/inmobiliaria.service';
import { hashPassword, verificarPassword } from '../../src/services/password.service';
import { desactivarUsuario, emitirEnlace, revocarEnlaces, updateUser } from '../../src/services/usuario.service';
import { bloquearAdministracionUsuarios } from '../../src/services/usuarioLock';
import { crearInmobiliaria, crearUsuario, esperarBloqueados, prisma, resetDb, resultado, retenerLock } from './support/db';
import { desarmarPausa, pausarDespuesDe } from './support/pausa';

const ANTERIOR = 'clave-anterior-0';
const NUEVA = 'clave-nueva-1';
const PENDIENTE = { estado: 'PENDIENTE_ACTIVACION', activadoAt: null, password: null } as const;
let hash: string;

beforeAll(async () => { hash = await hashPassword(ANTERIOR); });
beforeEach(() => resetDb());
afterEach(desarmarPausa);
afterAll(() => prisma.$disconnect());

type Tipo = 'ACTIVACION' | 'RECUPERACION';
const TIPOS: Tipo[] = ['ACTIVACION', 'RECUPERACION'];

async function escenario(tipo: Tipo) {
    const admin = await crearUsuario('ADMINISTRADOR');
    const [inmo, otra] = [await crearInmobiliaria(), await crearInmobiliaria()];
    const u = await crearUsuario('INMOBILIARIA', { inmobiliariaId: inmo.id, password: hash, ...(tipo === 'ACTIVACION' && PENDIENTE) });
    const { token } = await emitirEnlace(u.id, tipo, admin);
    return { admin, inmo, otra, u, token, tipo };
}
type Escenario = Awaited<ReturnType<typeof escenario>>;

const leer = (id: number) => prisma.user.findUniqueOrThrow({ where: { id } });
const abiertos = (userId: number) => prisma.enlaceAcceso.count({ where: { userId, consumedAt: null, revokedAt: null } });
const acciones = async (id: number) =>
    (await prisma.auditoriaUsuario.findMany({ where: { targetUserId: id }, orderBy: { id: 'asc' } })).map((e) => e.accion);
const consumir = ({ tipo, token }: Pick<Escenario, 'tipo' | 'token'>, password = NUEVA) => consumirEnlace(tipo, token, password);

/** Uso que ya leyó el enlace como vigente y quedó detenido antes de su transacción. */
async function usoDetenidoAntes(e: Escenario) {
    const pausa = pausarDespuesDe({ modelo: 'enlaceAcceso', metodos: ['findUnique'] });
    const enCurso = resultado(consumir(e));
    await pausa.pausada;
    return { enCurso, continuar: pausa.continuar };
}
/** Uso con la cuenta bloqueada y el enlace ya marcado, todavía sin confirmar. */
async function usoDetenidoDentro(e: Pick<Escenario, 'tipo' | 'token'>) {
    const pausa = pausarDespuesDe({ modelo: 'enlaceAcceso', metodos: ['updateMany'], coincide: (a) => a.data.consumedAt });
    const enCurso = resultado(consumir(e));
    await pausa.pausada;
    return { enCurso, continuar: pausa.continuar };
}

test.each(TIPOS)('dos emisiones simultáneas de %s: queda un solo enlace abierto', async (tipo) => {
    const { admin, u } = await escenario(tipo);
    const lock = retenerLock((tx) => bloquearAdministracionUsuarios(tx as never));
    await lock.tomado;
    const emisiones = [emitirEnlace(u.id, tipo, admin), emitirEnlace(u.id, tipo, admin)].map(resultado);
    await esperarBloqueados(2);
    lock.liberar();
    await lock.terminado;

    const rs = await Promise.all(emisiones);
    expect(rs.map((r) => r.ok)).toEqual([true, true]);
    expect(await abiertos(u.id)).toBe(1);
    const usos = [];
    for (const r of rs) if (r.ok) usos.push(await consumir({ tipo, token: r.value.token }));
    expect(usos.sort()).toEqual([false, true]);
});

describe.each(TIPOS)('uso de un enlace de %s', (tipo) => {
    test('dos usos simultáneos: uno solo fija su contraseña', async () => {
        const e = await escenario(tipo);
        const fila = retenerLock((tx) => tx.$queryRaw`SELECT "id" FROM "User" WHERE "id" = ${e.u.id} FOR UPDATE`);
        await fila.tomado;
        const claves = ['clave-del-primero', 'clave-del-segundo'];
        const usos = claves.map((c) => consumir(e, c));
        await esperarBloqueados(2); // los dos ya dieron el enlace por válido
        fila.liberar();
        await fila.terminado;

        const resultados = await Promise.all(usos);
        expect([...resultados].sort()).toEqual([false, true]);
        const { password, estado } = await leer(e.u.id);
        expect(estado).toBe('ACTIVO');
        expect(await verificarPassword(claves[resultados.indexOf(true)], password)).toBe(true);
        expect((await acciones(e.u.id)).filter((a) => a === tipo)).toHaveLength(1);
    });

    const CAMBIOS: Array<[string, (e: Escenario) => Promise<unknown>]> = [
        ['regenerar el enlace', ({ u, admin }) => emitirEnlace(u.id, tipo, admin)],
        ['revocarlo', ({ u, admin }) => revocarEnlaces(u.id, admin)],
        ['desactivar la cuenta', ({ u, admin }) => desactivarUsuario(u.id, admin)],
        ['cambiar el email', ({ u, admin }) => updateUser(u.id, { email: 'nuevo@federala.test' }, admin)],
        ['cambiar el rol', ({ u, admin }) => updateUser(u.id, { rol: 'TECNICO' }, admin)],
        ['cambiar la inmobiliaria', ({ u, otra, admin }) => updateUser(u.id, { inmobiliariaId: otra.id }, admin)],
        ['dar de baja la inmobiliaria', ({ inmo, admin }) => eliminarInmobiliaria(inmo.id, admin)],
    ];

    test.each(CAMBIOS)('%s confirma primero → el uso se rechaza sin efectos', async (_nombre, cambiar) => {
        const e = await escenario(tipo);
        const uso = await usoDetenidoAntes(e);
        await cambiar(e);
        const trasElCambio = await leer(e.u.id);
        uso.continuar();

        expect(await uso.enCurso).toEqual({ ok: true, value: false });
        expect(await leer(e.u.id)).toEqual(trasElCambio);
        expect(trasElCambio.password).toBe(e.u.password);
        expect(await acciones(e.u.id)).not.toContain(tipo);
    });

    test.each(CAMBIOS)('el uso confirma primero → %s espera y decide con la cuenta ya cambiada', async (nombre, cambiar) => {
        const e = await escenario(tipo);
        const uso = await usoDetenidoDentro(e);
        const cambio = resultado(cambiar(e));
        await esperarBloqueados(1);
        uso.continuar();

        expect(await uso.enCurso).toEqual({ ok: true, value: true });
        const r = await cambio;
        const regenera = nombre === 'regenerar el enlace';
        // Regenerar una activación ya no corresponde: la cuenta quedó activa.
        if (regenera && tipo === 'ACTIVACION') expect(r).toMatchObject({ ok: false, error: { statusCode: 409 } });
        else expect(r.ok).toBe(true);

        const final = await leer(e.u.id);
        expect(await verificarPassword(NUEVA, final.password)).toBe(true);
        expect(final.activadoAt).not.toBeNull();
        expect(final.estado).toBe(nombre === 'desactivar la cuenta' ? 'INACTIVO' : 'ACTIVO');
        expect(await abiertos(e.u.id)).toBe(regenera && tipo === 'RECUPERACION' ? 1 : 0);
    });
});

test('desactivar mientras termina la activación audita el estado que la cuenta tenía de verdad', async () => {
    const e = await escenario('ACTIVACION');
    const uso = await usoDetenidoDentro(e);
    const baja = resultado(desactivarUsuario(e.u.id, e.admin));
    await esperarBloqueados(1);
    uso.continuar();
    await uso.enCurso;
    expect((await baja).ok).toBe(true);
    const evento = await prisma.auditoriaUsuario.findFirstOrThrow({ where: { accion: 'DESACTIVACION' } });
    expect(evento.detalles).toEqual({ anterior: 'ACTIVO', nuevo: 'INACTIVO' });
});

test('el último administrador operativo sigue protegido mientras otro se activa', async () => {
    const admin = await crearUsuario('ADMINISTRADOR');
    const nuevo = await crearUsuario('ADMINISTRADOR', PENDIENTE);
    const { token } = await emitirEnlace(nuevo.id, 'ACTIVACION', admin);
    const uso = await usoDetenidoDentro({ tipo: 'ACTIVACION', token });
    // La activación no está confirmada: todavía no cuenta.
    expect(await resultado(desactivarUsuario(admin.id, admin))).toMatchObject({ ok: false, error: { statusCode: 409 } });
    uso.continuar();
    expect(await uso.enCurso).toEqual({ ok: true, value: true });
    await desactivarUsuario(admin.id, admin);
    expect((await leer(nuevo.id)).estado).toBe('ACTIVO');
});
