import { cambioPasswordSchema, perfilSchema } from '../../../src/validations/cuenta.validation';

const errores = (r: { success: boolean; error?: { issues: Array<{ path: PropertyKey[]; message: string }> } }) =>
    r.success ? [] : r.error!.issues.map((i) => ({ field: i.path.join('.'), message: i.message }));

describe('perfilSchema', () => {
    test('solo el nombre, con las reglas de la administración de usuarios', () => {
        expect(perfilSchema.parse({ username: '  Ana Gómez ' })).toEqual({ username: 'Ana Gómez' });
        expect(perfilSchema.safeParse({ username: '   ' }).success).toBe(false);
        expect(perfilSchema.safeParse({ username: 'x'.repeat(31) }).success).toBe(false);
        expect(perfilSchema.safeParse({}).success).toBe(false);
    });

    test.each([{ email: 'otro@mail.com' }, { rol: 'ADMINISTRADOR' }, { inmobiliariaId: 3 }, { estado: 'ACTIVO' }, { id: 2 }, { password: 'x' }])(
        'rechaza cualquier otro campo: %o', (extra) => {
            expect(errores(perfilSchema.safeParse({ username: 'Ana', ...extra }))).toEqual([{ field: '', message: 'Solo se puede enviar username' }]);
        },
    );
});

describe('cambioPasswordSchema', () => {
    const con = (body: object) => errores(cambioPasswordSchema.safeParse(body));

    test('la actual no pasa por la política; la nueva sí', () => {
        expect(con({ passwordActual: 'corta', passwordNueva: 'una frase bastante larga' })).toEqual([]);
        expect(con({ passwordActual: 'corta', passwordNueva: 'corta-11-ch' })).toEqual([
            { field: 'passwordNueva', message: 'La contraseña debe tener al menos 12 caracteres' },
        ]);
        expect(con({ passwordActual: 'corta', passwordNueva: 'Password1234' })).toEqual([
            { field: 'passwordNueva', message: 'Esa contraseña es demasiado común. Elegí otra.' },
        ]);
        expect(con({ passwordActual: '', passwordNueva: 'una frase bastante larga' })).toEqual([
            { field: 'passwordActual', message: 'La contraseña es obligatoria' },
        ]);
    });

    test('rechaza una nueva idéntica a la actual, pero no una que solo cambia mayúsculas o espacios', () => {
        expect(con({ passwordActual: 'una frase bastante larga', passwordNueva: 'una frase bastante larga' })).toEqual([
            { field: 'passwordNueva', message: 'La contraseña nueva tiene que ser distinta de la actual' },
        ]);
        expect(con({ passwordActual: 'una frase bastante larga', passwordNueva: 'Una frase bastante larga' })).toEqual([]);
        expect(con({ passwordActual: 'una frase bastante larga', passwordNueva: 'una frase bastante larga ' })).toEqual([]);
    });

    test('es estricto: la confirmación u otros campos no se aceptan', () => {
        expect(con({ passwordActual: 'actual', passwordNueva: 'una frase bastante larga', confirmacion: 'una frase bastante larga' })).toEqual([
            { field: '', message: 'Solo se puede enviar passwordActual y passwordNueva' },
        ]);
        expect(con({ passwordActual: 'actual', passwordNueva: 'una frase bastante larga', userId: 2 }).length).toBe(1);
    });
});
