// Límites del login por cuenta y generales: la política con un reloj controlado y su efecto por HTTP.
jest.mock('../../../src/services/auth.service', () => ({ login: jest.fn() }));

import request from 'supertest';
import app from '../../../src/app';
import { login } from '../../../src/services/auth.service';
import {
    createLoginLimits,
    LOGIN_FALLOS_GENERAL,
    LOGIN_FALLOS_POR_CUENTA,
    LOGIN_VENTANA_CUENTA_MS,
    LOGIN_VENTANA_GENERAL_MS,
    loginLimits,
} from '../../../src/utils/loginLimits';
import { CSRF, useTestWebEnv } from '../../support/http';

describe('createLoginLimits', () => {
    let t: number;
    let limites: ReturnType<typeof createLoginLimits>;

    beforeEach(() => {
        t = 1_000_000;
        limites = createLoginLimits({ ahora: () => t });
    });

    const fallar = (email: string, veces: number) => {
        for (let i = 0; i < veces; i++) expect(limites.reservar(email).permitido).toBe(true);
    };

    test('una cuenta se bloquea a los 10 fallos, con el tiempo que falta, y se libera al vencer', () => {
        fallar('a@mail.com', LOGIN_FALLOS_POR_CUENTA);
        t += 60_000;
        expect(limites.reservar('a@mail.com')).toEqual({
            permitido: false, motivo: 'cuenta', reintentarEnSegundos: LOGIN_VENTANA_CUENTA_MS / 1000 - 60,
        });
        expect(limites.reservar('b@mail.com').permitido).toBe(true);
        t += LOGIN_VENTANA_CUENTA_MS - 60_000;
        expect(limites.reservar('a@mail.com').permitido).toBe(true);
    });

    test('los intentos bloqueados no alargan la ventana', () => {
        fallar('a@mail.com', LOGIN_FALLOS_POR_CUENTA);
        for (let i = 0; i < 100; i++) limites.reservar('a@mail.com');
        t += LOGIN_VENTANA_CUENTA_MS;
        expect(limites.reservar('a@mail.com').permitido).toBe(true);
    });

    test('entrar bien borra los fallos de esa cuenta', () => {
        fallar('a@mail.com', LOGIN_FALLOS_POR_CUENTA - 1);
        const reserva = limites.reservar('a@mail.com');
        if (reserva.permitido) reserva.exito();
        expect(limites.tamano()).toBe(0);
        fallar('a@mail.com', LOGIN_FALLOS_POR_CUENTA);
        expect(limites.reservar('a@mail.com').permitido).toBe(false);
    });

    test('un intento liberado (error interno) no cuenta', () => {
        for (let i = 0; i < LOGIN_FALLOS_GENERAL * 2; i++) {
            const reserva = limites.reservar('a@mail.com');
            if (!reserva.permitido) throw new Error('no debía bloquearse');
            reserva.liberar();
        }
        expect(limites.tamano()).toBe(0);
    });

    test('el límite general frena los intentos repartidos entre muchas cuentas y se renueva por minuto', () => {
        for (let i = 0; i < LOGIN_FALLOS_GENERAL; i++) fallar(`p${i}@mail.com`, 1);
        expect(limites.reservar('nueva@mail.com')).toEqual({
            permitido: false, motivo: 'general', reintentarEnSegundos: LOGIN_VENTANA_GENERAL_MS / 1000,
        });
        t += LOGIN_VENTANA_GENERAL_MS;
        expect(limites.reservar('nueva@mail.com').permitido).toBe(true);
    });

    test('la memoria queda acotada con emails inventados y se vacía al vencer', () => {
        const minutos = LOGIN_VENTANA_CUENTA_MS / LOGIN_VENTANA_GENERAL_MS;
        const techo = LOGIN_FALLOS_GENERAL * (minutos + 1);
        for (let minuto = 0; minuto < minutos * 3; minuto++) {
            for (let i = 0; i < 500; i++) limites.reservar(`inventado-${minuto}-${i}@mail.com`);
            expect(limites.tamano()).toBeLessThanOrEqual(techo);
            t += LOGIN_VENTANA_GENERAL_MS;
        }
        t += LOGIN_VENTANA_CUENTA_MS;
        limites.reservar('a@mail.com');
        expect(limites.tamano()).toBe(1);
    });
});

describe('POST /api/auth/login', () => {
    useTestWebEnv();
    const loginMock = login as jest.Mock;
    let warn: jest.SpyInstance;

    const rechazo = (statusCode: number) => Object.assign(new Error('Credenciales inválidas'), { statusCode });
    const entrar = (email: string) => request(app).post('/api/auth/login').set(CSRF).send({ email, password: 'clave-1234' });

    beforeEach(() => {
        loginLimits.reset();
        loginMock.mockReset().mockRejectedValue(rechazo(401));
        warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    });
    afterEach(() => warn.mockRestore());

    const motivos = () => warn.mock.calls.map((c) => String(c[0])).filter((l) => l.includes('[RATE_LIMIT]')).map((l) => JSON.parse(l).motivo);

    test('por cuenta: 429 con Retry-After, sin verificar la contraseña y sin afectar a otra cuenta', async () => {
        // Mayúsculas y espacios son la misma cuenta.
        for (let i = 0; i < LOGIN_FALLOS_POR_CUENTA; i++) {
            expect((await entrar(i % 2 ? 'A@mail.com' : ' a@mail.com ')).status).toBe(401);
        }
        loginMock.mockClear();

        const res = await entrar('a@mail.com');

        expect(res.status).toBe(429);
        expect(res.body.code).toBe('TOO_MANY_REQUESTS');
        expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
        expect(loginMock).not.toHaveBeenCalled();
        expect(motivos()).toEqual(['cuenta']);
        expect(JSON.stringify(warn.mock.calls)).not.toContain('a@mail.com');
        expect((await entrar('b@mail.com')).status).toBe(401);
    });

    test('intentos simultáneos no pasan el límite', async () => {
        const respuestas = await Promise.all(Array.from({ length: LOGIN_FALLOS_POR_CUENTA + 5 }, () => entrar('a@mail.com')));
        expect(respuestas.filter((r) => r.status === 429)).toHaveLength(5);
        expect(loginMock).toHaveBeenCalledTimes(LOGIN_FALLOS_POR_CUENTA);
    });

    test('un error interno responde 500 y no consume el cupo de la cuenta', async () => {
        const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        loginMock.mockRejectedValue(new Error('db caída'));
        for (let i = 0; i < LOGIN_FALLOS_POR_CUENTA + 1; i++) expect((await entrar('a@mail.com')).status).toBe(500);
        expect(loginLimits.tamano()).toBe(0);
        error.mockRestore();
    });

    test('sin capacidad para verificar: 429 con Retry-After, sin consumir el cupo de la cuenta', async () => {
        loginMock.mockRejectedValue(rechazo(429));
        const res = await entrar('a@mail.com');
        expect(res.status).toBe(429);
        expect(res.headers['retry-after']).toBe('5');
        expect(motivos()).toEqual(['capacidad']);
        expect(loginLimits.tamano()).toBe(0);
    });
});
