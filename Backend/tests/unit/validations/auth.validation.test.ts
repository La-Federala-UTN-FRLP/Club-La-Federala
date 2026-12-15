import { loginSchema, usarEnlaceSchema } from '../../../src/validations/auth.validation';

describe('loginSchema', () => {
    test('normaliza el email antes de validarlo (trim + minúsculas)', () => {
        const result = loginSchema.safeParse({ email: '  Usuario@Mail.COM ', password: 'secreto1' });
        expect(result.success).toBe(true);
        expect(result.data?.email).toBe('usuario@mail.com');
    });

    test('no modifica la password', () => {
        const result = loginSchema.safeParse({ email: 'usuario@mail.com', password: '  clave segura  ' });
        expect(result.success).toBe(true);
        expect(result.data?.password === '  clave segura  ').toBe(true);
    });

    test('no aplica la política de contraseñas nuevas, pero acota el largo', () => {
        const con = (password: string) => loginSchema.safeParse({ email: 'usuario@mail.com', password }).success;
        expect([con('a'), con('x'.repeat(128))]).toEqual([true, true]);
        expect([con(''), con('x'.repeat(129))]).toEqual([false, false]);
    });

    test('rechaza email inválido', () => {
        expect(loginSchema.safeParse({ email: 'no-es-email', password: 'secreto1' }).success).toBe(false);
    });
});

describe('usarEnlaceSchema', () => {
    const con = (password: unknown, token: unknown = 'x') => usarEnlaceSchema.safeParse({ token, password });

    test('la contraseña nueva va de 6 a 128 caracteres y no se modifica', () => {
        expect(['12345', 'x'.repeat(129), '', undefined].map((p) => con(p).success)).toEqual([false, false, false, false]);
        expect([con('123456').success, con('x'.repeat(128)).success]).toEqual([true, true]);
        const exacta = '  Cláve  Ñ\u0301 ';
        expect(con(exacta).data?.password === exacta).toBe(true);
    });

    test('el token tiene que ser un texto; su forma la comprueba el service', () => {
        expect(con('123456', 'corto').success).toBe(true);
        expect([con('123456', { contains: '' }).success, con('123456', null).success]).toEqual([false, false]);
        expect(usarEnlaceSchema.safeParse({ password: '123456' }).success).toBe(false);
    });
});
