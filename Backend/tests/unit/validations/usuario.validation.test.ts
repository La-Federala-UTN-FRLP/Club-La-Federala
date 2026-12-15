import { 
    createUsuarioSchema, 
    updateUsuarioSchema,
    getUsuarioSchema,
} from '../../../src/validations/usuario.validation';
import { createInmobiliariaSchema, updateInmobiliariaSchema } from '../../../src/validations/inmobiliaria.validation';

//--- Tests para createUsuarioSchema ---
describe('createUsuarioSchema', () => {
    test('debe validar correctamente un usuario válido', () => {
        // ARRANGE
        const validUsuario = {
            username: 'testuser',
            rol: 'ADMINISTRADOR',
            email: 'test@example.com',
        };

        // ACT & ASSERT
        expect(() => createUsuarioSchema.parse(validUsuario)).not.toThrow();
    });

    test('debe rechazar un username vacío', () => {
        // ARRANGE
        const invalidUsuario = {
            username: '',
            rol: 'ADMINISTRADOR',
            email: 'test@example.com',
        };

        // ACT & ASSERT
        expect(() => createUsuarioSchema.parse(invalidUsuario)).toThrow();
    });

    test('debe rechazar un username muy largo', () => {
        // ARRANGE
        const invalidUsuario = {
            username: 'a'.repeat(31),
            rol: 'ADMINISTRADOR',
            email: 'test@example.com',
        };

        // ACT & ASSERT
        expect(() => createUsuarioSchema.parse(invalidUsuario)).toThrow();
    });

    test('debe rechazar un rol inválido', () => {
        // ARRANGE
        const invalidUsuario = {
            username: 'testuser',
            rol: 'ROL_INVALIDO',
            email: 'test@example.com',
        };

        // ACT & ASSERT
        expect(() => createUsuarioSchema.parse(invalidUsuario)).toThrow();
    });

    test('debe rechazar un email inválido', () => {
        // ARRANGE
        const invalidUsuario = {
            username: 'testuser',
            rol: 'ADMINISTRADOR',
            email: 'email-invalido',
        };

        // ACT & ASSERT
        expect(() => createUsuarioSchema.parse(invalidUsuario)).toThrow();
    });

    test('debe rechazar un email muy largo', () => {
        // ARRANGE
        const invalidUsuario = {
            username: 'testuser',
            rol: 'ADMINISTRADOR',
            email: 'a'.repeat(95) + '@example.com',
        };

        // ACT & ASSERT
        expect(() => createUsuarioSchema.parse(invalidUsuario)).toThrow();
    });

    test('debe validar todos los roles válidos', () => {
        // ARRANGE
        const roles = ['ADMINISTRADOR', 'INMOBILIARIA', 'GESTOR', 'TECNICO'];

        // ACT & ASSERT
        roles.forEach(rol => {
            const validUsuario = {
                username: 'testuser',
                    rol,
                email: 'test@example.com',
            };
            expect(() => createUsuarioSchema.parse(validUsuario)).not.toThrow();
        });
    });
});

//--- Tests para updateUsuarioSchema ---
describe('updateUsuarioSchema', () => {
    test('rechaza un update vacío o con solo claves desconocidas', () => {
        expect(updateUsuarioSchema.safeParse({}).success).toBe(false);
        expect(updateUsuarioSchema.safeParse({ campoInventado: 1 }).success).toBe(false);
    });

    test('debe validar correctamente una actualización parcial', () => {
        // ARRANGE
        const updateData = {
            username: 'newusername',
        };

        // ACT & ASSERT
        expect(() => updateUsuarioSchema.parse(updateData)).not.toThrow();
    });

    test('debe validar correctamente múltiples campos', () => {
        // ARRANGE
        const updateData = {
            username: 'newusername',
            email: 'newemail@example.com',
        };

        // ACT & ASSERT
        expect(() => updateUsuarioSchema.parse(updateData)).not.toThrow();
    });

    test('debe rechazar un username vacío en actualización', () => {
        // ARRANGE
        const invalidUpdate = {
            username: '',
        };

        // ACT & ASSERT
        expect(() => updateUsuarioSchema.parse(invalidUpdate)).toThrow();
    });
});

//--- Tests para getUsuarioSchema ---
describe('getUsuarioSchema', () => {
    test('debe validar correctamente un ID válido', () => {
        // ARRANGE
        const validParams = { id: '1' };

        // ACT & ASSERT
        expect(() => getUsuarioSchema.parse(validParams)).not.toThrow();
    });

    test('debe rechazar un ID negativo', () => {
        // ARRANGE
        const invalidParams = { id: '-1' };

        // ACT & ASSERT
        expect(() => getUsuarioSchema.parse(invalidParams)).toThrow();
    });

    test('debe convertir string a número correctamente', () => {
        // ARRANGE
        const validParams = { id: '5' };

        // ACT & ASSERT
        expect(() => getUsuarioSchema.parse(validParams)).not.toThrow();
    });
});

//--- Contraseña retirada (D4.3A) e inmobiliaria de la cuenta (D4.1) ---
describe('contraseña e inmobiliariaId', () => {
    const base = { username: 'testuser', rol: 'INMOBILIARIA', email: 'test@example.com' };

    test.each(['clave-segura-1', '', null])('una contraseña (%p) se rechaza en el alta y en la edición', (password) => {
        for (const r of [createUsuarioSchema.safeParse({ ...base, password }), updateUsuarioSchema.safeParse({ username: 'otro', password })]) {
            expect(r.success).toBe(false);
            expect(r.error!.issues.map((i) => [i.path[0], i.message])).toEqual([['password', expect.stringContaining('enlace')]]);
        }
    });

    test.each([['entero', 5, true], ['string canónico', '5', true], ['null', null, true], ['cero', 0, false], ['texto', 'x', false]])(
        'inmobiliariaId %s', (_caso, inmobiliariaId, valido) => {
            expect(createUsuarioSchema.safeParse({ ...base, inmobiliariaId }).success).toBe(valido);
            expect(updateUsuarioSchema.safeParse({ inmobiliariaId }).success).toBe(valido);
        },
    );

    test('el estado no forma parte del contrato de alta ni de edición', () => {
        const alta = createUsuarioSchema.safeParse({ ...base, estado: 'ACTIVO' });
        expect(alta.success && alta.data).not.toHaveProperty('estado');
        expect(updateUsuarioSchema.safeParse({ estado: 'ACTIVO' }).success).toBe(false);
    });
});

describe('inmobiliarias: el vínculo con la cuenta se administra desde usuarios', () => {
    test.each([5, '5', null])('userId %p se rechaza en el alta y en la edición', (userId) => {
        for (const r of [
            createInmobiliariaSchema.safeParse({ nombre: 'A', razonSocial: 'A SA', userId }),
            updateInmobiliariaSchema.safeParse({ nombre: 'A', userId }),
        ]) {
            expect(r.success).toBe(false);
            expect(r.error!.issues[0].message).toMatch(/administración de usuarios/);
        }
    });
});

//--- Normalización: trim/minúsculas antes de validar ---
describe('normalización de usuario (create y update)', () => {
    const base = { username: 'testuser', rol: 'GESTOR', email: 'test@example.com' };

    test('email con espacios y mayúsculas se normaliza antes de validarse', () => {
        const created = createUsuarioSchema.safeParse({ ...base, email: '  Usuario@Mail.COM ' });
        const updated = updateUsuarioSchema.safeParse({ email: '  Usuario@Mail.COM ' });
        expect(created.success && created.data.email).toBe('usuario@mail.com');
        expect(updated.success && updated.data.email).toBe('usuario@mail.com');
    });

    test('username vacío tras el trim se rechaza', () => {
        expect(createUsuarioSchema.safeParse({ ...base, username: '   ' }).success).toBe(false);
        expect(updateUsuarioSchema.safeParse({ username: '   ' }).success).toBe(false);
    });

    test('username se normaliza con trim', () => {
        const result = createUsuarioSchema.safeParse({ ...base, username: '  juan  ' });
        expect(result.success && result.data.username).toBe('juan');
    });
});
