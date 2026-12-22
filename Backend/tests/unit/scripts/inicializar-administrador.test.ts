// Inicialización del primer administrador: contrato de entrada, guardas de destino, sobre cifrado y regla de
// elegibilidad. Sin base de datos (la integración está en tests/integration/inicializacion.*.int.test.ts).
import { generateKeyPairSync } from 'node:crypto';
import { generarCredencial } from '../../../src/utils/credencial';
import { abrirSobre, generarParDeClaves, sellarSobre } from '../../../src/scripts/sobre/sobreCifrado';
import { abrirActivacion, sellarActivacion, validarContenido, validarOrigen } from '../../../src/scripts/inicializar-administrador/contenido';
import { EntradaInvalida, leerEntrada } from '../../../src/scripts/inicializar-administrador/entrada';
import { assertDestino, GuardaError, PRODUCCION_JOB, PRODUCCION_PROYECTO, type DependenciasGuarda } from '../../../src/scripts/inicializar-administrador/guardas';
import { decidir, type Estado } from '../../../src/scripts/inicializar-administrador/inicializacion';

const claves = generarParDeClaves();
const otrasClaves = generarParDeClaves();
const TOKEN = generarCredencial();
const ORIGEN = 'https://cclf-produccion.web.app';

const entradaValida = (extra: Record<string, string | undefined> = {}) => ({
    BOOTSTRAP_ADMIN_EMAIL: '  Admin.Club@LaFederala.test ',
    BOOTSTRAP_ADMIN_NOMBRE: '  Administración del Club ',
    BOOTSTRAP_CONFIRMAR: 'admin.club@lafederala.test',
    BOOTSTRAP_PUBLIC_KEY: claves.publicKeyB64,
    PATH: '/usr/bin',
    ...extra,
});
const errorDe = (fn: () => unknown): Error => {
    try { fn(); } catch (e) { return e as Error; }
    throw new Error('se esperaba un error');
};

describe('entrada', () => {
    test('normaliza email y nombre como /usuarios y acepta la clave de keygen', () => {
        expect(leerEntrada(entradaValida())).toEqual({
            email: 'admin.club@lafederala.test',
            nombre: 'Administración del Club',
            clavePublica: claves.publicKeyB64,
        });
    });

    test('la confirmación compara con la misma normalización', () => {
        expect(leerEntrada(entradaValida({ BOOTSTRAP_CONFIRMAR: ' ADMIN.CLUB@lafederala.test ' })).email).toBe('admin.club@lafederala.test');
        expect(errorDe(() => leerEntrada(entradaValida({ BOOTSTRAP_CONFIRMAR: 'otra@lafederala.test' }))).message).toBe('BOOTSTRAP_CONFIRMAR no coincide con BOOTSTRAP_ADMIN_EMAIL');
        expect(errorDe(() => leerEntrada(entradaValida({ BOOTSTRAP_CONFIRMAR: undefined }))).message).toMatch(/^Falta BOOTSTRAP_CONFIRMAR/);
    });

    test.each([
        ['sin email', { BOOTSTRAP_ADMIN_EMAIL: undefined }, /^Falta BOOTSTRAP_ADMIN_EMAIL/],
        ['email inválido', { BOOTSTRAP_ADMIN_EMAIL: 'no-es-un-email', BOOTSTRAP_CONFIRMAR: 'no-es-un-email' }, /^BOOTSTRAP_ADMIN_EMAIL: El correo electrónico no es válido/],
        ['email de más de 100', { BOOTSTRAP_ADMIN_EMAIL: `${'a'.repeat(95)}@x.test`, BOOTSTRAP_CONFIRMAR: `${'a'.repeat(95)}@x.test` }, /no puede exceder los 100/],
        ['nombre vacío', { BOOTSTRAP_ADMIN_NOMBRE: '   ' }, /^BOOTSTRAP_ADMIN_NOMBRE: El nombre de usuario es obligatorio/],
        ['nombre de más de 30', { BOOTSTRAP_ADMIN_NOMBRE: 'x'.repeat(31) }, /no puede exceder los 30/],
        ['sin clave', { BOOTSTRAP_PUBLIC_KEY: undefined }, /^Falta BOOTSTRAP_PUBLIC_KEY/],
    ])('rechaza: %s', (_caso, extra, mensaje) => {
        const e = errorDe(() => leerEntrada(entradaValida(extra)));
        expect(e).toBeInstanceOf(EntradaInvalida);
        expect(e.message).toMatch(mensaje);
    });

    test('no admite contraseñas, hashes, tokens, claves privadas ni el rol', () => {
        for (const variable of ['BOOTSTRAP_ADMIN_PASSWORD', 'BOOTSTRAP_PASSWORD_HASH', 'BOOTSTRAP_TOKEN', 'BOOTSTRAP_PRIVATE_KEY', 'BOOTSTRAP_ADMIN_ROL']) {
            const e = errorDe(() => leerEntrada(entradaValida({ [variable]: 'valor-que-no-debe-aparecer' })));
            expect(e.message).toContain(variable);
            expect(e.message).not.toContain('valor-que-no-debe-aparecer');
        }
    });

    test('valida la clave pública antes de cualquier escritura', () => {
        const rsa2048 = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
        const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'der', type: 'spki' }).toString('base64');
        for (const clave of [rsa2048, ec, 'bm8gZXMgdW5hIGNsYXZl', claves.privateKeyPem, 'A'.repeat(3000), 'con espacios y símbolos!']) {
            const e = errorDe(() => leerEntrada(entradaValida({ BOOTSTRAP_PUBLIC_KEY: clave })));
            expect(e).toBeInstanceOf(EntradaInvalida);
            expect(e.message).toMatch(/BOOTSTRAP_PUBLIC_KEY/);
            // Ni siquiera un fragmento de una clave privada pegada por error.
            expect(e.message).not.toContain('PRIVATE');
        }
    });
});

describe('guardas de destino', () => {
    const deps = (extra: Partial<DependenciasGuarda> = {}): DependenciasGuarda => ({
        env: { DATABASE_URL: 'postgresql://u:p@127.0.0.1:55432/federala_bootstrap_test?schema=public' },
        conexion: async () => ({ base: 'federala_bootstrap_test', administrado: false }),
        proyecto: async () => null,
        ...extra,
    });
    const prod = (extra: Partial<DependenciasGuarda> = {}) => deps({
        env: { DATABASE_URL: 'postgresql://federala_app:x@10.60.0.3:5432/federala_production', CLOUD_RUN_JOB: PRODUCCION_JOB },
        conexion: async () => ({ base: 'federala_production', administrado: true }),
        proyecto: async () => PRODUCCION_PROYECTO,
        ...extra,
    });
    const rechazo = async (p: Promise<unknown>) => {
        const e = await p.then(() => null, (err) => err);
        expect(e).toBeInstanceOf(GuardaError);
        return (e as Error).message;
    };

    test('local: base descartable en localhost, fuera de Cloud Run', async () => {
        await expect(assertDestino('local', 'federala_bootstrap_test', deps())).resolves.toBe('local');
    });

    test('producción: solo el Job autorizado, en el proyecto de producción y con la base indicada', async () => {
        await expect(assertDestino('produccion', 'federala_production', prod())).resolves.toBe('produccion');
    });

    test.each([
        ['sin target', undefined, 'federala_bootstrap_test', deps(), /--target/],
        ['target desconocido', 'staging', 'federala_bootstrap_test', deps(), /--target/],
        ['sin expect-db', 'local', undefined, deps(), /--expect-db/],
        ['local con base remota', 'local', 'federala_bootstrap_test', deps({ env: { DATABASE_URL: 'postgresql://u:p@10.0.0.5/federala_bootstrap_test' } }), /localhost/],
        ['local por socket de Cloud SQL', 'local', 'federala_bootstrap_test', deps({ env: { DATABASE_URL: 'postgresql://u:p@localhost/federala_bootstrap_test?host=/cloudsql/x' } }), /localhost|parámetros/],
        ['local en Cloud Run', 'local', 'federala_bootstrap_test', deps({ env: { DATABASE_URL: 'postgresql://u:p@localhost/federala_bootstrap_test', CLOUD_RUN_JOB: 'x' } }), /Cloud Run/],
        ['local con una base no descartable', 'local', 'federala_production', deps({ conexion: async () => ({ base: 'federala_production', administrado: false }) }), /descartable/],
        ['local contra un servicio administrado (proxy)', 'local', 'federala_bootstrap_test', deps({ conexion: async () => ({ base: 'federala_bootstrap_test', administrado: true }) }), /administrado/],
        ['otra base que la esperada', 'local', 'federala_bootstrap_test', deps({ conexion: async () => ({ base: 'federala_dev', administrado: false }) }), /no coincide/],
        ['producción fuera del Job', 'produccion', 'federala_production', prod({ env: { DATABASE_URL: 'postgresql://a:b@10.60.0.3/federala_production', CLOUD_RUN_JOB: 'federala-prod-migrate' } }), /Job/],
        ['producción en otro proyecto', 'produccion', 'federala_production', prod({ proyecto: async () => 'la-federala-staging-utn' }), /proyecto/],
        ['producción sin metadata (fuera de GCP)', 'produccion', 'federala_production', prod({ proyecto: async () => null }), /proyecto/],
        ['producción con base en localhost', 'produccion', 'federala_production', prod({ env: { DATABASE_URL: 'postgresql://a:b@127.0.0.1/federala_production', CLOUD_RUN_JOB: PRODUCCION_JOB } }), /localhost/],
        ['sin DATABASE_URL', 'local', 'federala_bootstrap_test', deps({ env: {} }), /DATABASE_URL/],
    ])('rechaza: %s', async (_caso, target, base, d, mensaje) => {
        const m = await rechazo(assertDestino(target, base, d));
        expect(m).toMatch(mensaje);
        expect(m).not.toMatch(/u:p@|a:b@|federala_app:x/);
    });

    test('no consulta la base si el destino ya es inválido', async () => {
        const conexion = jest.fn();
        await rechazo(assertDestino('local', 'federala_bootstrap_test', deps({ env: { DATABASE_URL: 'postgresql://u:p@10.0.0.5/x' }, conexion })));
        expect(conexion).not.toHaveBeenCalled();
    });
});

describe('sobre cifrado (compartido con el seed de staging)', () => {
    test('sella y abre con el par correcto, y conserva el formato v1', () => {
        const sobre = sellarSobre(claves.publicKeyB64, { hola: 'mundo' });
        expect(JSON.parse(Buffer.from(sobre, 'base64').toString('utf8'))).toMatchObject({ v: 1, alg: 'RSA-OAEP-256+A256GCM' });
        expect(abrirSobre(claves.privateKeyPem, sobre)).toEqual({ hola: 'mundo' });
    });

    test('no se abre con otra clave privada', () => {
        const sobre = sellarSobre(claves.publicKeyB64, { secreto: true });
        expect(() => abrirSobre(otrasClaves.privateKeyPem, sobre)).toThrow();
    });

    test.each(['ct', 'tag', 'iv', 'ek'])('detecta un sobre con %s alterado', (campo) => {
        const sobre = JSON.parse(Buffer.from(sellarSobre(claves.publicKeyB64, { secreto: true }), 'base64').toString('utf8'));
        const bytes = Buffer.from(sobre[campo], 'base64');
        bytes[0] ^= 0x01;
        sobre[campo] = bytes.toString('base64');
        expect(() => abrirSobre(claves.privateKeyPem, Buffer.from(JSON.stringify(sobre)).toString('base64'))).toThrow();
    });

    test('el sobre no contiene el secreto en claro', () => {
        const sobre = sellarActivacion(claves.publicKeyB64, { cuentaId: 1, email: 'a@b.test', token: TOKEN, expiresAt: new Date() });
        expect(sobre).not.toContain(TOKEN);
        expect(Buffer.from(sobre, 'base64').toString('utf8')).not.toContain(TOKEN);
    });
});

describe('contenido del sobre de activación', () => {
    const expiresAt = new Date('2026-12-24T10:00:00.000Z');
    const sobre = sellarActivacion(claves.publicKeyB64, { cuentaId: 7, email: 'admin.club@lafederala.test', token: TOKEN, expiresAt });

    test('abre y arma el enlace con el formato de siempre, sobre el origen que indica quien lo abre', () => {
        const r = abrirActivacion(claves.privateKeyPem, sobre, ORIGEN, new Date('2026-12-22T10:00:00Z'));
        expect(r).toEqual({ enlace: `${ORIGEN}/activar#token=${TOKEN}`, email: 'admin.club@lafederala.test', cuentaId: 7, expiresAt: expiresAt.toISOString(), vencido: false });
        expect(abrirActivacion(claves.privateKeyPem, sobre, 'http://localhost:5174', new Date('2026-12-22T10:00:00Z')).enlace).toBe(`http://localhost:5174/activar#token=${TOKEN}`);
    });

    test('marca un enlace vencido', () => {
        expect(abrirActivacion(claves.privateKeyPem, sobre, ORIGEN, new Date('2026-12-25T10:00:00Z')).vencido).toBe(true);
    });

    test('con otra clave privada o un sobre alterado, un error sin detalles', () => {
        expect(() => abrirActivacion(otrasClaves.privateKeyPem, sobre, ORIGEN)).toThrow(/la clave privada no corresponde o el sobre está alterado/);
        expect(() => abrirActivacion(claves.privateKeyPem, `${sobre.slice(0, -8)}AAAAAAA=`, ORIGEN)).toThrow(/alterado o incompleto/);
    });

    test.each([
        'javascript:alert(1)', 'https://evil.test/activar', 'https://cclf-produccion.web.app/?x=1', 'https://user:pw@cclf-produccion.web.app',
        'http://cclf-produccion.web.app', 'ftp://cclf-produccion.web.app', '', 'no es una url',
    ])('rechaza el origen %p', (origen) => {
        expect(() => validarOrigen(origen)).toThrow(/--origen/);
    });

    test('valida la forma del contenido descifrado', () => {
        const bueno = { tipo: 'ACTIVACION_ADMINISTRADOR', version: 1, cuentaId: 1, email: 'a@b.test', token: TOKEN, expiresAt: expiresAt.toISOString() };
        expect(validarContenido(bueno)).toEqual(bueno);
        for (const malo of [
            null, [], { ...bueno, tipo: 'OTRO' }, { ...bueno, version: 2 }, { ...bueno, cuentaId: 0 }, { ...bueno, email: 'x' },
            { ...bueno, token: 'corto' }, { ...bueno, expiresAt: 'mañana' },
        ]) {
            const e = errorDe(() => validarContenido(malo));
            expect(e.message).toBe('El sobre no contiene un enlace de activación de administrador válido');
        }
        // Un sobre de credenciales de staging no se confunde con uno de activación.
        const deStaging = sellarSobre(claves.publicKeyB64, [{ email: 'a@b.test', username: 'a', role: 'GESTOR', password: 'x' }]);
        expect(() => abrirActivacion(claves.privateKeyPem, deStaging, ORIGEN)).toThrow(/no contiene un enlace/);
    });
});

describe('regla de elegibilidad', () => {
    const cuenta = (id: number, email: string, role = 'ADMINISTRADOR', estado = 'PENDIENTE_ACTIVACION') =>
        ({ id, email, username: `c${id}`, role, estado }) as Estado['pendientes'][number];
    const estado = (e: Partial<Estado>): Estado => ({ operativos: 0, pendientes: [], inactivos: 0, existente: null, ...e });
    const EMAIL = 'admin.club@lafederala.test';

    test('base sin administradores: crea', () => expect(decidir(estado({}), EMAIL)).toEqual({ accion: 'CREAR' }));
    test('los inactivos no impiden crear', () => expect(decidir(estado({ inactivos: 3 }), EMAIL)).toEqual({ accion: 'CREAR' }));
    test('un operativo rechaza, aunque haya un pendiente con ese email', () => {
        const p = cuenta(2, EMAIL);
        expect(decidir(estado({ operativos: 1, pendientes: [p], existente: p }), EMAIL)).toEqual({ accion: 'RECHAZAR', motivo: 'ADMINISTRADOR_OPERATIVO' });
    });
    test('el pendiente con el mismo email: reemite', () => {
        const p = cuenta(2, EMAIL);
        expect(decidir(estado({ pendientes: [p], existente: p }), EMAIL)).toEqual({ accion: 'REEMITIR', cuenta: p });
    });
    test('un pendiente con otro email: rechaza', () => {
        expect(decidir(estado({ pendientes: [cuenta(2, 'otro@lafederala.test')] }), EMAIL)).toEqual({ accion: 'RECHAZAR', motivo: 'OTRO_PENDIENTE' });
    });
    test('varios pendientes: rechaza aunque uno sea el pedido', () => {
        const p = cuenta(2, EMAIL);
        expect(decidir(estado({ pendientes: [p, cuenta(3, 'otro@lafederala.test')], existente: p }), EMAIL)).toEqual({ accion: 'RECHAZAR', motivo: 'PENDIENTES_MULTIPLES' });
    });
    test.each([['GESTOR', 'ACTIVO'], ['TECNICO', 'PENDIENTE_ACTIVACION'], ['ADMINISTRADOR', 'INACTIVO']])('el email de una cuenta %s %s: rechaza, sin elevar ni reactivar', (role, est) => {
        expect(decidir(estado({ existente: cuenta(5, EMAIL, role, est) }), EMAIL)).toEqual({ accion: 'RECHAZAR', motivo: 'EMAIL_DE_OTRA_CUENTA' });
    });
});
