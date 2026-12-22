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

    test('la contraseña nueva cumple la política (12 a 128, fuera de la lista) y no se modifica', () => {
        expect(['x'.repeat(11), 'x'.repeat(129), 'lafederala2026', '', undefined].map((p) => con(p).success))
            .toEqual([false, false, false, false, false]);
        expect([con('x'.repeat(12)).success, con('x'.repeat(128)).success]).toEqual([true, true]);
        const exacta = '  Cláve  Ñ\u0301 larga ';
        expect(con(exacta).data?.password === exacta).toBe(true);
    });

    test('el token tiene que ser un texto; su forma la comprueba el service', () => {
        const clave = 'clave-nueva-1';
        expect(con(clave, 'corto').success).toBe(true);
        expect([con(clave, { contains: '' }).success, con(clave, null).success]).toEqual([false, false]);
        expect(usarEnlaceSchema.safeParse({ password: clave }).success).toBe(false);
    });
});
