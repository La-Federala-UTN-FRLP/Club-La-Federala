import argon2 from 'argon2';
import {
    ARGON2_EN_ESPERA,
    ARGON2_PARAMETROS,
    ARGON2_SIMULTANEAS,
    HASH_FICTICIO,
    hashPassword,
    verificarPassword,
} from '../../../src/services/password.service';

afterEach(() => jest.restoreAllMocks());

describe('Argon2id', () => {
    test('parámetros acordados', () => {
        expect(ARGON2_PARAMETROS).toEqual({ type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
    });

    test('el hash lleva esos parámetros y una sal propia', async () => {
        const a = await hashPassword('clave-de-prueba');
        const b = await hashPassword('clave-de-prueba');
        expect(a).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
        expect(a).not.toBe(b);
        await expect(verificarPassword('clave-de-prueba', a)).resolves.toBe(true);
        await expect(verificarPassword('otra-clave', a)).resolves.toBe(false);
    });

    test('la contraseña se usa exacta: sin trim ni cambio de mayúsculas', async () => {
        const hash = await hashPassword('  Clave Ñandú  ');
        await expect(verificarPassword('  Clave Ñandú  ', hash)).resolves.toBe(true);
        await expect(verificarPassword('Clave Ñandú', hash)).resolves.toBe(false);
        await expect(verificarPassword('  clave ñandú  ', hash)).resolves.toBe(false);
    });

    test('cuenta toda la contraseña, también después del byte 72', async () => {
        const hash = await hashPassword(`${'a'.repeat(100)}1`);
        await expect(verificarPassword(`${'a'.repeat(100)}2`, hash)).resolves.toBe(false);
    });

    test('HASH_FICTICIO cuesta lo mismo que un hash real', () => {
        expect(HASH_FICTICIO).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
        expect(argon2.needsRehash(HASH_FICTICIO, ARGON2_PARAMETROS)).toBe(false);
    });

    test.each([
        ['null', null],
        ['undefined', undefined],
        ['un hash bcrypt', `$2b$10$${'a'.repeat(53)}`],
    ])('sin un hash utilizable (%s) verifica contra HASH_FICTICIO y da false', async (_caso, hash) => {
        const verify = jest.spyOn(argon2, 'verify').mockResolvedValue(true);
        await expect(verificarPassword('x', hash)).resolves.toBe(false);
        expect(verify).toHaveBeenCalledTimes(1);
        expect(verify).toHaveBeenCalledWith(HASH_FICTICIO, 'x');
    });
});

describe('capacidad', () => {
    test('corren dos a la vez, diez esperan y el resto recibe 429', async () => {
        const terminar: Array<() => void> = [];
        let maximo = 0;
        let enCurso = 0;
        jest.spyOn(argon2, 'verify').mockImplementation(async () => {
            maximo = Math.max(maximo, ++enCurso);
            await new Promise<void>((resolve) => terminar.push(resolve));
            enCurso--;
            return true;
        });

        const total = ARGON2_SIMULTANEAS + ARGON2_EN_ESPERA;
        const aceptadas = Array.from({ length: total }, () => verificarPassword('x', HASH_FICTICIO));
        await expect(verificarPassword('x', HASH_FICTICIO)).rejects.toMatchObject({ statusCode: 429 });

        for (let i = 0; i < total; i++) {
            while (terminar.length === 0) await new Promise((resolve) => setImmediate(resolve));
            terminar.shift()!();
        }
        await expect(Promise.all(aceptadas)).resolves.toEqual(Array(total).fill(true));
        expect(maximo).toBe(ARGON2_SIMULTANEAS);
    });

    test('un error libera el lugar', async () => {
        const verify = jest.spyOn(argon2, 'verify').mockRejectedValue(new Error('fallo nativo'));
        for (let i = 0; i < ARGON2_SIMULTANEAS + 1; i++) {
            await expect(verificarPassword('x', HASH_FICTICIO)).rejects.toThrow('fallo nativo');
        }
        verify.mockResolvedValue(true);
        await expect(verificarPassword('x', HASH_FICTICIO)).resolves.toBe(true);
    });
});
