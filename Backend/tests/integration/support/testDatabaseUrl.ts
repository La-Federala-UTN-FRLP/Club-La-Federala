// Contrato de la base de los tests de integración. Se valida antes de importar Prisma porque los
// tests vacían todas las tablas (TRUNCATE): ante la duda, se rechaza (fail-closed).
//
// Se acepta solo una base PostgreSQL local y descartable:
// - host de loopback (localhost, 127.0.0.1, [::1]): el CI usa el service container publicado en
//   127.0.0.1 y el desarrollo local el servicio `db-test` de docker-compose en 127.0.0.1:55432;
// - nombre de base marcado como de prueba (`test` o `ci` como palabra: fed_test, federala_ci);
// - sin parámetros que cambien el destino real: solo `schema`. Por ejemplo, `?host=/cloudsql/...`
//   conectaría por socket a otra instancia aunque el host diga localhost.
// Una base de desarrollo local (por ejemplo, la de docker-compose) no cumple el nombre y se rechaza.
// La conexión efectiva se verifica además en resetDb (support/db.ts) antes del primer TRUNCATE.
// Las reglas son las de scripts/guards/localDatabase.ts, compartidas con los seeds de desarrollo.
import { checkLocalPostgresUrl, TEST_DATABASE_NAME } from '../../../scripts/guards/localDatabase';

export class TestDatabaseUrlError extends Error {
    constructor(reason: string) {
        super(`TEST_DATABASE_URL rechazada: ${reason}. Los tests de integración vacían la base; usar una PostgreSQL local y descartable (ver docs/development/setup-local.md).`);
        this.name = 'TestDatabaseUrlError';
    }
}

/** Devuelve la URL si cumple el contrato; si no, lanza TestDatabaseUrlError sin conectarse a nada. */
export function assertDisposableTestDatabaseUrl(raw: string | undefined): string {
    const check = checkLocalPostgresUrl(raw, TEST_DATABASE_NAME);
    if (!check.ok) throw new TestDatabaseUrlError(check.reason);
    return raw as string;
}

/** Nombre de la base de una TEST_DATABASE_URL ya validada. */
export function testDatabaseName(raw: string | undefined): string {
    const check = checkLocalPostgresUrl(raw, TEST_DATABASE_NAME);
    if (!check.ok) throw new TestDatabaseUrlError(check.reason);
    return check.database;
}
