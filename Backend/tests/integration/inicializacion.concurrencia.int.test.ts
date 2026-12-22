// Carreras de la inicialización del primer administrador (D4.3C). PostgreSQL real y services reales, sin
// sleeps: cada orden se fuerza con una pausa (support/pausa) o con un lock retenido.
jest.mock('../../src/config/prisma', () => {
    const real = jest.requireActual('../../src/config/prisma').default;
    return { __esModule: true, default: jest.requireActual('./support/pausa').envolver(real) };
});

import { abrirActivacion } from '../../src/scripts/inicializar-administrador/contenido';
import type { EntradaInicializacion } from '../../src/scripts/inicializar-administrador/entrada';
import { InicializacionRechazada, inicializarAdministrador } from '../../src/scripts/inicializar-administrador/inicializacion';
import { generarParDeClaves } from '../../src/scripts/sobre/sobreCifrado';
import { consumirEnlace } from '../../src/services/enlaceAcceso.service';
import { bloquearAdministracionUsuarios } from '../../src/services/usuarioLock';
import { esperarBloqueados, prisma, resetDb, resultado, retenerLock } from './support/db';
import { desarmarPausa, pausarDespuesDe } from './support/pausa';

const EMAIL = 'admin.club@lafederala.test';
const ELEGIDA = 'una frase elegida por el titular';
const claves = generarParDeClaves();
const entrada = (email = EMAIL): EntradaInicializacion => ({ email, nombre: 'Administración del Club', clavePublica: claves.publicKeyB64 });
const tokenDe = (sobre: string) => /#token=(.+)$/.exec(abrirActivacion(claves.privateKeyPem, sobre, 'https://cclf-produccion.web.app').enlace)![1];
const inicializar = (email?: string) => inicializarAdministrador(prisma, entrada(email));
const motivo = (r: Awaited<ReturnType<typeof resultado>>) => (!r.ok && r.error instanceof InicializacionRechazada ? r.error.motivo : r);

beforeEach(() => resetDb());
afterEach(desarmarPausa);
afterAll(() => prisma.$disconnect());

test('dos inicializaciones simultáneas con el mismo email: una crea y la otra reemite; queda una cuenta y un enlace', async () => {
    const [a, b] = await Promise.all([inicializar(), inicializar()]);
    expect([a.resultado, b.resultado].sort()).toEqual(['CREADA', 'REEMITIDA']);
    expect(a.cuentaId).toBe(b.cuentaId);
    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.auditoriaUsuario.count({ where: { accion: 'CREACION' } })).toBe(1);
    expect(await prisma.enlaceAcceso.count({ where: { revokedAt: null } })).toBe(1);
    // Solo sirve el enlace de la que confirmó última.
    const [primero, ultimo] = a.resultado === 'CREADA' ? [a, b] : [b, a];
    expect(await consumirEnlace('ACTIVACION', tokenDe(primero.sobre), ELEGIDA)).toBe(false);
    expect(await consumirEnlace('ACTIVACION', tokenDe(ultimo.sobre), ELEGIDA)).toBe(true);
});

test('dos inicializaciones simultáneas con emails distintos: una crea y la otra se rechaza', async () => {
    const [a, b] = await Promise.all([resultado(inicializar()), resultado(inicializar('otro@lafederala.test'))]);
    const exitos = [a, b].filter((r) => r.ok);
    expect(exitos).toHaveLength(1);
    expect(motivo([a, b].find((r) => !r.ok)!)).toBe('OTRO_PENDIENTE');
    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.enlaceAcceso.count()).toBe(1);
});

test('activación en curso del pendiente: la inicialización espera, ve al administrador operativo y no cambia nada', async () => {
    const { sobre, cuentaId } = await inicializar();
    // La activación ya bloqueó la cuenta y marcó el enlace, sin confirmar todavía.
    const pausa = pausarDespuesDe({ modelo: 'enlaceAcceso', metodos: ['updateMany'], coincide: (a) => a.data.consumedAt });
    const activacion = resultado(consumirEnlace('ACTIVACION', tokenDe(sobre), ELEGIDA));
    await pausa.pausada;

    const reemision = resultado(inicializar());
    await esperarBloqueados(1); // espera la fila de la cuenta pendiente
    pausa.continuar();

    expect(await activacion).toEqual({ ok: true, value: true });
    expect(motivo(await reemision)).toBe('ADMINISTRADOR_OPERATIVO');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: cuentaId } })).estado).toBe('ACTIVO');
    expect(await prisma.enlaceAcceso.count()).toBe(1);
    expect(await prisma.auditoriaUsuario.count({ where: { accion: 'EMISION_ENLACE' } })).toBe(1);
});

test('reemisión en curso: el uso simultáneo del enlace anterior espera y lo encuentra revocado', async () => {
    const primera = await inicializar();
    // La reemisión tiene los locks (administración y cuenta) y ya leyó el estado.
    const pausa = pausarDespuesDe({ modelo: 'user', metodos: ['findUnique'], coincide: (a) => a.where?.email === EMAIL });
    const reemision = resultado(inicializar());
    await pausa.pausada;

    const uso = resultado(consumirEnlace('ACTIVACION', tokenDe(primera.sobre), ELEGIDA));
    await esperarBloqueados(1);
    pausa.continuar();

    const r = await reemision;
    expect(r.ok && r.value.resultado).toBe('REEMITIDA');
    expect(await uso).toEqual({ ok: true, value: false });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: primera.cuentaId } })).estado).toBe('PENDIENTE_ACTIVACION');
    expect(await consumirEnlace('ACTIVACION', tokenDe((r as { value: { sobre: string } }).value.sobre), ELEGIDA)).toBe(true);
});

test('una operación administrativa en curso: la inicialización espera el lock y decide con lo que esa operación dejó', async () => {
    // Como un alta por /usuarios: toma el lock de administración y crea un administrador pendiente.
    const alta = retenerLock(bloquearAdministracionUsuarios, (tx) => tx.user.create({
        data: { username: 'Otra', email: 'otra@lafederala.test', role: 'ADMINISTRADOR', estado: 'PENDIENTE_ACTIVACION' },
    }));
    await alta.tomado;
    const ini = resultado(inicializar());
    await esperarBloqueados(1);
    alta.liberar();
    await alta.terminado;

    expect(motivo(await ini)).toBe('OTRO_PENDIENTE');
    expect(await prisma.user.count()).toBe(1);
    expect(await prisma.enlaceAcceso.count()).toBe(0);
});
