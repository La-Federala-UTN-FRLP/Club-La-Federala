// Setup de los tests de integración: apunta el Prisma de la app a la base de prueba ANTES de que se
// importe src/config/prisma. Sin TEST_DATABASE_URL válida los tests fallan (no se saltean en silencio).
// DATABASE_URL y DIRECT_URL heredadas (o de un .env) se reemplazan: nunca apuntan a otro destino.
import { assertDisposableTestDatabaseUrl } from './support/testDatabaseUrl';

const url = assertDisposableTestDatabaseUrl(process.env.TEST_DATABASE_URL);
process.env.DATABASE_URL = url;
process.env.DIRECT_URL = url;
process.env.NODE_ENV = 'test';
