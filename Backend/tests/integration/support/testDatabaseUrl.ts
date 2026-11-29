// Contrato de la base de los tests de integración. Se valida antes de importar Prisma porque los
// tests vacían todas las tablas (TRUNCATE): ante la duda, se rechaza (fail-closed).
//
// Se acepta solo una base PostgreSQL local y descartable:
// - host de loopback (localhost, 127.0.0.1, [::1]): el CI usa el service container publicado en
//   127.0.0.1 y el desarrollo local un contenedor en 127.0.0.1:55432;
// - nombre de base marcado como de prueba (`test` o `ci` como palabra: fed_test, federala_ci);
// - sin parámetros que cambien el destino real: solo `schema`. Por ejemplo, `?host=/cloudsql/...`
//   conectaría por socket a otra instancia aunque el host diga localhost.
// Una base de desarrollo local (por ejemplo, la de docker-compose) no cumple el nombre y se rechaza.

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
const TEST_DATABASE_NAME = /(^|[_-])(test|ci)($|[_-])/i;
const ALLOWED_PARAMS = new Set(['schema']);

export class TestDatabaseUrlError extends Error {
    constructor(reason: string) {
        super(`TEST_DATABASE_URL rechazada: ${reason}. Los tests de integración vacían la base; usar una PostgreSQL local y descartable (ver docs/development/setup-local.md).`);
        this.name = 'TestDatabaseUrlError';
    }
}

/** Devuelve la URL si cumple el contrato; si no, lanza TestDatabaseUrlError sin conectarse a nada. */
export function assertDisposableTestDatabaseUrl(raw: string | undefined): string {
    if (raw === undefined || raw.trim() === '') {
        throw new TestDatabaseUrlError('falta la variable');
    }
    let url: URL;
    try {
        url = new URL(raw);
    } catch {
        throw new TestDatabaseUrlError('no es una URL válida');
    }
    if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
        throw new TestDatabaseUrlError(`protocolo ${url.protocol} no soportado`);
    }
    const host = url.hostname.toLowerCase();
    if (!LOOPBACK_HOSTS.has(host)) {
        throw new TestDatabaseUrlError(`el host "${host || '(vacío)'}" no es local (se acepta localhost, 127.0.0.1 o [::1])`);
    }
    const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
    if (!TEST_DATABASE_NAME.test(database)) {
        throw new TestDatabaseUrlError(`el nombre de base "${database || '(vacío)'}" no está marcado como de prueba (debe contener "test" o "ci" como palabra)`);
    }
    for (const key of url.searchParams.keys()) {
        if (!ALLOWED_PARAMS.has(key)) {
            throw new TestDatabaseUrlError(`parámetro "${key}" no permitido (solo schema)`);
        }
    }
    return raw;
}
