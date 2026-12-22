import {
    excedeMaximo, largoPassword, PASSWORD_MAX, PASSWORD_MIN, passwordIngresadaSchema, passwordSchema,
} from '../../../src/validations/password.validation';
import { esPasswordDebil, PASSWORDS_DEBILES } from '../../../src/validations/passwordsDebiles';

const problema = (password: unknown) => {
    const r = passwordSchema.safeParse(password);
    return r.success ? null : r.error.issues.map((i) => i.message);
};

describe('política de contraseñas nuevas', () => {
    test('de 12 a 128 caracteres, sin reglas de composición', () => {
        expect([PASSWORD_MIN, PASSWORD_MAX]).toEqual([12, 128]);
        expect(problema('a'.repeat(11))).toEqual(['La contraseña debe tener al menos 12 caracteres']);
        expect(problema('solo minusculas')).toBeNull();
        expect(problema('x'.repeat(128))).toBeNull();
        expect(problema('x'.repeat(129))).toEqual(['La contraseña no puede exceder los 128 caracteres']);
        expect(problema(undefined)).not.toBeNull();
    });

    test('cuenta caracteres Unicode, no unidades UTF-16: un emoji es uno', () => {
        expect(largoPassword('😀')).toBe(1);
        expect(problema('😀'.repeat(11))).toEqual(['La contraseña debe tener al menos 12 caracteres']);
        expect(problema('😀'.repeat(12))).toBeNull();
        expect(problema('😀'.repeat(128))).toBeNull(); // 256 unidades UTF-16
        expect(problema('😀'.repeat(129))).toEqual(['La contraseña no puede exceder los 128 caracteres']);
    });

    test('acepta espacios y la usa exacta: sin recortar ni normalizar', () => {
        const exacta = '  frase con Ñ́ y espacios  ';
        expect(passwordSchema.parse(exacta) === exacta).toBe(true);
    });

    test('un texto enorme se descarta sin recorrerlo', () => {
        expect(excedeMaximo('x'.repeat(PASSWORD_MAX * 2 + 1))).toBe(true);
        expect(problema('x'.repeat(100_000))).toEqual(['La contraseña no puede exceder los 128 caracteres']);
    });

    test('rechaza una contraseña de la lista, sin distinguir mayúsculas, y solo por coincidencia exacta', () => {
        expect(problema('LaFederala2026')).toEqual(['Esa contraseña es demasiado común. Elegí otra.']);
        expect(problema('123456789012')).toEqual(['Esa contraseña es demasiado común. Elegí otra.']);
        expect(problema('mi casa en lafederala2026')).toBeNull();
        expect(problema('lafederala2026 ')).toBeNull();
    });
});

describe('lista de contraseñas débiles', () => {
    test('se puede mantener: en minúsculas, sin repetidos y de al menos PASSWORD_MIN caracteres', () => {
        expect(PASSWORDS_DEBILES.filter((p) => p !== p.toLowerCase())).toEqual([]);
        expect(PASSWORDS_DEBILES.filter((p) => largoPassword(p) < PASSWORD_MIN)).toEqual([]);
        expect(new Set(PASSWORDS_DEBILES).size).toBe(PASSWORDS_DEBILES.length);
        expect(PASSWORDS_DEBILES.every(esPasswordDebil)).toBe(true);
    });
});

describe('contraseña ya existente (login, contraseña actual)', () => {
    const valida = (p: string) => passwordIngresadaSchema.safeParse(p).success;

    test('no aplica la política: las contraseñas anteriores siguen sirviendo', () => {
        expect([valida('a'), valida('123456'), valida('lafederala2026')]).toEqual([true, true, true]);
    });

    test('acota el largo con el mismo criterio Unicode que la política', () => {
        expect([valida(''), valida('x'.repeat(129)), valida('😀'.repeat(129))]).toEqual([false, false, false]);
        expect([valida('x'.repeat(128)), valida('😀'.repeat(128))]).toEqual([true, true]);
    });
});
