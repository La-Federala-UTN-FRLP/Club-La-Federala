// Contrato de TEST_DATABASE_URL de los tests de integración. Funciones puras: ningún caso se conecta.
import { assertDisposableTestDatabaseUrl, TestDatabaseUrlError } from '../../integration/support/testDatabaseUrl';

describe('TEST_DATABASE_URL: acepta solo PostgreSQL local y descartable', () => {
    test.each([
        ['CI (service container)', 'postgresql://federala_ci:federala_ci@127.0.0.1:5432/federala_ci?schema=public'],
        ['desarrollo local documentado', 'postgresql://test:test@127.0.0.1:55432/fed_test?schema=public'],
        ['esquema postgres: y localhost', 'postgres://u:p@localhost:5432/test'],
        ['IPv6 de loopback', 'postgresql://u:p@[::1]:5432/fed-ci'],
        ['host en mayúsculas', 'postgresql://u:p@LOCALHOST/fed_test'],
    ])('acepta %s', (_caso, url) => {
        expect(assertDisposableTestDatabaseUrl(url)).toBe(url);
    });

    test.each([
        ['ausente', undefined],
        ['vacía', ''],
        ['solo espacios', '   '],
        ['inválida', 'no es una url'],
        ['otro motor', 'mysql://u:p@127.0.0.1:3306/fed_test'],
        ['Supabase', 'postgresql://u:p@db.abcd.supabase.co:5432/fed_test'],
        ['AWS RDS', 'postgresql://u:p@db.abc.us-east-1.rds.amazonaws.com:5432/fed_test'],
        ['Neon', 'postgresql://u:p@ep-x.us-east-2.aws.neon.tech/fed_test'],
        ['IP pública (Cloud SQL)', 'postgresql://u:p@34.95.10.20:5432/fed_test'],
        ['IP privada 10/8', 'postgresql://u:p@10.20.0.3:5432/fed_test'],
        ['IP privada 192.168/16', 'postgresql://u:p@192.168.1.10:5432/fed_test'],
        ['hostname de compose', 'postgresql://u:p@db:5432/fed_test'],
        ['otra IP de loopback no documentada', 'postgresql://u:p@127.0.0.2:5432/fed_test'],
        ['loopback en decimal', 'postgresql://u:p@2130706433:5432/fed_test'],
        ['base de desarrollo en localhost', 'postgresql://u:p@127.0.0.1:5432/federala?schema=public'],
        ['nombre que contiene "ci" sin ser palabra', 'postgresql://u:p@127.0.0.1:5432/precios'],
        ['sin nombre de base', 'postgresql://u:p@127.0.0.1:5432/'],
        ['socket de Cloud SQL por parámetro host', 'postgresql://u:p@localhost/fed_test?host=/cloudsql/proyecto:region:instancia'],
        ['otro parámetro de conexión', 'postgresql://u:p@127.0.0.1:5432/fed_test?sslmode=require'],
    ])('rechaza %s', (_caso, url) => {
        expect(() => assertDisposableTestDatabaseUrl(url)).toThrow(TestDatabaseUrlError);
    });

    test('el mensaje no repite la URL (puede contener credenciales)', () => {
        expect(() => assertDisposableTestDatabaseUrl('postgresql://u:secreto@10.0.0.1:5432/fed_test')).toThrow(/^(?!.*secreto).*$/s);
    });
});

describe('setup de integración', () => {
    const original = { ...process.env };
    afterEach(() => {
        process.env = { ...original };
    });

    test('reemplaza DATABASE_URL y DIRECT_URL heredadas por la URL de prueba', () => {
        const url = 'postgresql://federala_ci:federala_ci@127.0.0.1:5432/federala_ci?schema=public';
        process.env.TEST_DATABASE_URL = url;
        process.env.DATABASE_URL = 'postgresql://u:p@34.95.10.20:5432/federala';
        process.env.DIRECT_URL = 'postgresql://u:p@10.20.0.3:5432/federala';
        jest.isolateModules(() => require('../../integration/setup'));
        expect(process.env.DATABASE_URL).toBe(url);
        expect(process.env.DIRECT_URL).toBe(url);
    });

    test('con una URL rechazada falla antes de tocar DATABASE_URL', () => {
        process.env.TEST_DATABASE_URL = 'postgresql://u:p@34.95.10.20:5432/fed_test';
        process.env.DATABASE_URL = 'sin-cambios';
        // isolateModules carga otra instancia de la clase: se compara por mensaje.
        expect(() => jest.isolateModules(() => require('../../integration/setup'))).toThrow(/^TEST_DATABASE_URL rechazada: el host/);
        expect(process.env.DATABASE_URL).toBe('sin-cambios');
    });
});
