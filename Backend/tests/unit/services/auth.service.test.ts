// Login con Prisma y password.service mockeados: qué se verifica, con qué error y en qué orden.
// El comportamiento transaccional está en tests/integration/sesiones*.int.test.ts.
jest.mock('../../../src/config/prisma', () => ({ user: { findUnique: jest.fn() }, $transaction: jest.fn() }));
jest.mock('../../../src/services/password.service', () => ({ verificarPassword: jest.fn() }));
jest.mock('../../../src/services/sesion.service', () => ({ crearSesion: jest.fn(), revocarSesion: jest.fn() }));
jest.mock('../../../src/services/usuarioLock', () => ({ bloquearCuentaParaSesion: jest.fn() }));

import { login } from '../../../src/services/auth.service';
import prisma from '../../../src/config/prisma';
import { verificarPassword } from '../../../src/services/password.service';
import { crearSesion, revocarSesion } from '../../../src/services/sesion.service';
import { bloquearCuentaParaSesion } from '../../../src/services/usuarioLock';

const findUnique = prisma.user.findUnique as jest.Mock;
const transaccion = prisma.$transaction as unknown as jest.Mock;
const verificar = verificarPassword as jest.Mock;
const crear = crearSesion as jest.Mock;

const USUARIO = {
    id: 3,
    username: 'inmo',
    email: 'usuario@mail.com',
    password: '$argon2id$hash-del-usuario',
    role: 'INMOBILIARIA',
    estado: 'ACTIVO',
    createdAt: new Date('2026-01-01'),
    inmobiliaria: { id: 5, nombre: 'Inmo Sur', estadoOperativo: 'OPERATIVO' },
};
const RECHAZO = { message: 'Credenciales inválidas', statusCode: 401 };
// Fila que relee la transacción; por defecto, la misma que se verificó.
let vigente: unknown;
let log: jest.SpyInstance;
let warn: jest.SpyInstance;

beforeEach(() => {
    jest.resetAllMocks();
    log = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    vigente = USUARIO;
    findUnique.mockResolvedValue(USUARIO);
    verificar.mockResolvedValue(true);
    crear.mockResolvedValue('credencial-nueva');
    transaccion.mockImplementation((fn) => fn({ user: { findUnique: jest.fn(async () => vigente) } }));
});
afterEach(() => {
    log.mockRestore();
    warn.mockRestore();
});

const salida = () => JSON.stringify([...warn.mock.calls, ...log.mock.calls]);

test('normaliza el email y entrega la contraseña exacta', async () => {
    await login({ email: '  Usuario@Mail.COM ', password: '  clave segura  ' });
    expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { email: 'usuario@mail.com' } }));
    // Comparación booleana para no volcar la contraseña en el mensaje de fallo.
    expect(verificar.mock.calls[0][0] === '  clave segura  ').toBe(true);
});

// No se miden milisegundos: se verifica que todos los rechazos hagan una verificación y respondan igual.
describe('rechazos indistinguibles', () => {
    test.each<[string, { password: string | null } | null, boolean]>([
        ['email inexistente', null, false],
        ['contraseña incorrecta', USUARIO, false],
        ['pendiente de activación', { ...USUARIO, estado: 'PENDIENTE_ACTIVACION', password: null } as never, false],
        ['inactiva con la contraseña correcta', { ...USUARIO, estado: 'INACTIVO' } as never, true],
        ['INMOBILIARIA sin inmobiliaria', { ...USUARIO, inmobiliaria: null } as never, true],
        ['de una inmobiliaria dada de baja', { ...USUARIO, inmobiliaria: { ...USUARIO.inmobiliaria, estadoOperativo: 'ELIMINADO' } } as never, true],
    ])('%s → mismo 401, una verificación y ninguna sesión', async (_caso, fila, passwordValida) => {
        findUnique.mockResolvedValue(fila);
        verificar.mockResolvedValue(passwordValida);

        await expect(login({ email: 'usuario@mail.com', password: 'x' })).rejects.toMatchObject(RECHAZO);

        expect(verificar).toHaveBeenCalledTimes(1);
        expect(verificar.mock.calls[0][1]).toBe(fila?.password);
        expect(transaccion).not.toHaveBeenCalled();
    });

    test('el log no lleva el email que se escribió ni la contraseña', async () => {
        findUnique.mockResolvedValue(null);
        await expect(login({ email: 'nadie@mail.com', password: 'clave-tipeada' })).rejects.toMatchObject(RECHAZO);
        expect(salida()).toContain('Inicio de sesión rechazado');
        expect(salida()).not.toContain('nadie@mail.com');
        expect(salida()).not.toContain('clave-tipeada');
    });
});

// La verificación corre fuera de la transacción; lo que cambió mientras tanto invalida el intento.
describe('la cuenta cambió durante la verificación', () => {
    test.each<[string, unknown]>([
        ['contraseña', { ...USUARIO, password: '$argon2id$otro' }],
        ['email', { ...USUARIO, email: 'otro@mail.com' }],
        ['rol', { ...USUARIO, role: 'TECNICO' }],
        ['inmobiliaria', { ...USUARIO, inmobiliaria: { ...USUARIO.inmobiliaria, id: 6 } }],
        ['desactivada', { ...USUARIO, estado: 'INACTIVO' }],
        ['inmobiliaria dada de baja', { ...USUARIO, inmobiliaria: { ...USUARIO.inmobiliaria, estadoOperativo: 'ELIMINADO' } }],
        ['eliminada', null],
    ])('%s → 401 sin crear la sesión', async (_caso, fila) => {
        vigente = fila;
        await expect(login({ email: 'usuario@mail.com', password: 'x' })).rejects.toMatchObject(RECHAZO);
        expect(bloquearCuentaParaSesion).toHaveBeenCalledWith(expect.anything(), { id: 3, inmobiliariaId: 5 });
        expect(crear).not.toHaveBeenCalled();
    });
});

describe('login válido', () => {
    test('devuelve la credencial y los datos públicos, sin la contraseña', async () => {
        const result = await login({ email: 'usuario@mail.com', password: 'correcta' });
        expect(result).toEqual({
            credencial: 'credencial-nueva',
            user: {
                id: 3, username: 'inmo', email: 'usuario@mail.com', role: 'INMOBILIARIA',
                createdAt: USUARIO.createdAt, inmobiliariaId: 5, inmobiliariaNombre: 'Inmo Sur',
            },
        });
        expect(revocarSesion).not.toHaveBeenCalled();
        expect(salida()).not.toContain('credencial-nueva');
    });

    test('cierra la sesión que el navegador ya tenía', async () => {
        await login({ email: 'usuario@mail.com', password: 'correcta' }, { credencialAnterior: 'credencial-vieja' });
        expect(revocarSesion).toHaveBeenCalledWith('credencial-vieja', expect.anything());
    });

    test('guarda la etiqueta del dispositivo en la sesión nueva (D4.3C)', async () => {
        await login({ email: 'usuario@mail.com', password: 'correcta' }, { dispositivo: 'Firefox · Linux' });
        expect(crear).toHaveBeenCalledWith(expect.anything(), 3, { dispositivo: 'Firefox · Linux' });
        crear.mockClear();
        await login({ email: 'usuario@mail.com', password: 'correcta' });
        expect(crear).toHaveBeenCalledWith(expect.anything(), 3, { dispositivo: undefined });
    });
});

test('un error de la base no se informa como credenciales inválidas', async () => {
    findUnique.mockRejectedValue(new Error('db caída'));
    await expect(login({ email: 'usuario@mail.com', password: 'x' })).rejects.toThrow('db caída');
});
