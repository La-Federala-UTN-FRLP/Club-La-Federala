# Puesta en marcha local

## Requisitos previos

- Node.js 24 LTS y npm (la misma versión mayor que usa la imagen Docker del backend).
- Docker Desktop/Compose si se usa el entorno integrado.
- PostgreSQL 17 (la versión de Cloud SQL) o el servicio `db` de `docker-compose.yml`. Si ya tenías el entorno con PostgreSQL 14, leé [PostgreSQL 17 y volúmenes anteriores](#postgresql-17-y-volúmenes-anteriores) antes de levantarlo.

## Instalación

```bash
cd Backend && npm install
cd ../frontend && npm install
```

## Variables de entorno

Copiar `Backend/.env.example` → `Backend/.env` (gitignored). No commitear secretos.

**WebEnv** (dev / `npm start`): `NODE_ENV`, `DATABASE_URL`; en `production` también `FRONTEND_URL`. El proveedor de storage es `STORAGE_PROVIDER` (`supabase` por defecto, o `gcs`). Con `supabase` hacen falta `SUPABASE_URL` y `SUPABASE_SERVICE_KEY`. Con `gcs` hace falta `GCS_BUCKET` y las variables `SUPABASE_*` pueden omitirse; el proceso usa Application Default Credentials, no una clave JSON. Opcionales con default: `PORT`, `SESSION_COOKIE_INSECURE_LOCAL`, `SUPABASE_BUCKET` (solo proveedor `supabase`, default `lotes-files`). El entorno local sigue en `supabase`.

Se validan al arrancar (fail-fast):

- `SESSION_COOKIE_INSECURE_LOCAL`: `true` en local, para que el navegador acepte la cookie de sesión por HTTP. En `production` el proceso no arranca con `true`.
- `FRONTEND_URL`: un único origin, requerido en `production`.

**JobEnv** (expiraciones): solo `DATABASE_URL`.

**Tooling Prisma:** `DIRECT_URL` además de `DATABASE_URL` para `prisma validate`, migraciones (`prisma migrate dev`, `prisma migrate deploy`), seeds y demás operaciones que validan el datasource (schema actual). `prisma generate` no las requiere (Prisma 6.18).

`FRONTEND_URL` es un único origin CORS (no CSV). En local: `http://localhost:5173`. Detalle en `docs/architecture/backend.md`.

**Frontend** (`frontend/.env.example`, todas opcionales): el frontend siempre llama a `/api` en su propio origen y Vite lo reenvía al backend.

- `API_PROXY_TARGET`: backend al que reenvía el servidor de desarrollo. Por defecto, `http://localhost:3000`.
- `VITE_RBAC_DISABLE_UI`: `true` desactiva el gating visual por rol, solo para maquetar. No usar fuera de desarrollo; el backend sigue autorizando.

Borrar del `.env` o `.env.local` del frontend (no versionados) las variables que ya no se leen: `VITE_API_BASE_URL`, `VITE_API_BASE`, `VITE_API_FORCE_ABSOLUTE`, `VITE_API_URL`, `VITE_AUTH_*` y `VITE_PROXI_TARGET`.

El servidor de desarrollo usa siempre el puerto 5173 y no arranca si está ocupado: es el único origen local que el backend autoriza. Entrar por `http://localhost:5173`, no por `127.0.0.1`.

## Ejecución

Desarrollo (TypeScript + watcher):

```bash
cd Backend && npm run dev
cd frontend && npm run dev
```

Arranque compilado del backend (el mismo contrato productivo):

```bash
cd Backend && npm run build && npm start
```

`npm start` ejecuta `node dist/server.js` y **no** corre el job de expiraciones.

### Docker: desarrollo vs producción

- `docker compose up --build` (desde la raíz) es el **entorno de desarrollo**: el backend usa el stage `deps` del Dockerfile (con devDependencies), monta el código por volumen, aplica migraciones y corre `npm run dev` (`ts-node-dev`). Compose interpola las variables `${…}` del servicio desde el `.env` de la raíz; las que no declara (por ejemplo Supabase) las carga la app desde `Backend/.env`, montado por el volumen.
- La **imagen productiva** es el stage final `runtime` de `Backend/Dockerfile`: solo `dist` y dependencias de producción (sin Prisma CLI), `NODE_ENV=production`, usuario sin privilegios, `node dist/server.js`. El job usa la misma imagen con el comando `node dist/jobs/runExpirations.js`.
- Las **migraciones** se ejecutan con el target `migrate` (`docker build --target migrate …`): Prisma CLI, schema y migraciones; comando `prisma migrate deploy`. Requiere `DATABASE_URL` y `DIRECT_URL`.

#### Variables de Compose (`.env` de la raíz)

El `.env` de la raíz no se versiona. Crealo con este contenido y reemplazá los `<...>` por valores locales inventados (ninguno es un secreto del equipo):

```dotenv
NODE_ENV=development
PORT=3000

# Base de desarrollo (servicio db, PostgreSQL 17). El nombre lleva "dev": los seeds rechazan bases sin marca.
POSTGRES_USER=federala
POSTGRES_PASSWORD=<contraseña local>
POSTGRES_DB=federala_dev

# El backend corre dentro de Compose y llega a la base por el hostname "db".
DATABASE_URL=postgresql://federala:<contraseña local>@db:5432/federala_dev?schema=public
DIRECT_URL=postgresql://federala:<contraseña local>@db:5432/federala_dev?schema=public
```

`Backend/.env` (copiado de `Backend/.env.example`) sigue haciendo falta para las variables que Compose no declara, como las de storage. Desde el host, para los seeds, la misma base se publica en `127.0.0.1:5432` (ver [Seeds de desarrollo y QA](#seeds-de-desarrollo-y-qa)). Para levantar solo la base: `docker compose up -d --wait db`.

```bash
docker build -t federala-backend Backend
```

El runtime de desarrollo no es el productivo: nunca desplegar `npm run dev`.

La imagen se construye sin `.env` ni secretos: durante `prisma generate`, el stage `build` usa URLs de base **dummy** solo en ese comando (no se conecta a nada y no quedan en la imagen). El runtime recibe las URLs reales por entorno.

Comprobar liveness (sin autenticación):

```bash
curl -i http://localhost:3000/health
```

Esperado: `200` y `{"status":"ok"}`. Eso no garantiza PostgreSQL ni Supabase.

## Job de expiraciones (manual)

El web no programa expiraciones. Para correrlas a mano contra la DB configurada en el entorno:

```bash
cd Backend && npm run jobs:expirations
```

Para validar el artefacto compilado:

```bash
cd Backend && npm run build && npm run jobs:expirations:prod
```

El job escribe en la base apuntada por `DATABASE_URL` (JobEnv). Carga `.env` local sin pisar env inyectada. No usarlo contra producción para pruebas.

## Build y pruebas

El build del backend genera Prisma Client (`prisma generate` no requiere `DATABASE_URL` ni `DIRECT_URL`; sí las requieren `prisma validate` y las migraciones), compila TypeScript y deja el cliente en `dist/generated/prisma`.

```bash
cd Backend && npm run build && npm test
cd frontend && npm run build && npm run lint:baseline
```

## Tests de integración (PostgreSQL real)

Las garantías que dependen de la base (índice único de prioridades, locks del borrado de personas y carreras entre requests) se prueban contra una base PostgreSQL 17 **descartable**, fuera de `npm test`.

1. Levantar la base de prueba (desde la raíz del repositorio). Es el servicio `db-test` de `docker-compose.yml`: PostgreSQL 17 en `127.0.0.1:55432`, base `fed_test`, credenciales ficticias y datos en memoria (`tmpfs`, sin volumen). No arranca con `docker compose up`.

   ```bash
   docker compose --profile test up -d --wait db-test
   ```

2. Aplicar las migraciones y correr las suites (desde `Backend/`).

   bash:

   ```bash
   export TEST_DATABASE_URL="postgresql://test:test@127.0.0.1:55432/fed_test?schema=public"
   npm run test:integration:migrate
   npm run test:integration
   ```

   PowerShell:

   ```powershell
   $env:TEST_DATABASE_URL = "postgresql://test:test@127.0.0.1:55432/fed_test?schema=public"
   npm run test:integration:migrate
   npm run test:integration
   ```

3. Al terminar, borrar el contenedor (los datos desaparecen con él; el resto del entorno no se toca):

   ```bash
   docker compose --profile test rm -sf db-test
   ```

Si el contenedor se reinicia, la base vuelve vacía: repetir `npm run test:integration:migrate`. Sin Compose sirve cualquier PostgreSQL 17 descartable en loopback, por ejemplo `docker run -d --name fed-pgtest -e POSTGRES_USER=test -e POSTGRES_PASSWORD=test -e POSTGRES_DB=fed_test -p 127.0.0.1:55432:5432 postgres:17-alpine`.

Los tests vacían la base en cada caso: nunca apuntar `TEST_DATABASE_URL` a una base con datos reales. Por eso:

- `tests/integration/setup.ts` y `npm run test:integration:migrate` solo aceptan una PostgreSQL de loopback (`localhost`, `127.0.0.1`, `[::1]`) con `test` o `ci` como palabra en el nombre de la base y sin otros parámetros que `schema`. Rechazan cualquier otra URL antes de conectarse y pasan esa URL a Prisma como `DATABASE_URL` y `DIRECT_URL`: un `.env` con otra base nunca se usa (detalle en [CI del backend](ci-backend.md#contrato-de-test_database_url)).
- Antes del primer `TRUNCATE` (`resetDb`) y antes de migrar (`test:integration:migrate`) se verifica la conexión efectiva: la base conectada debe ser la de la URL y el servidor no debe tener roles ni parámetros de un servicio administrado (Cloud SQL, RDS, Supabase y otros). Eso detecta un proxy local que exponga un servicio administrado en `127.0.0.1`, según señales conocidas: no es una prueba absoluta de identidad del servidor.
- La suite `tests/integration/infra.int.test.ts` comprueba que la base es PostgreSQL 17, que tiene aplicadas todas las migraciones del repositorio y que `resetDb` la vacía. `tests/integration/support/db.ts` ya trae helpers para casos de concurrencia (`retenerLock`, `esperarBloqueados`, `resultado`).

Los PRs que tocan `Backend/` corren esta misma secuencia en GitHub Actions: ver [CI del backend](ci-backend.md).

## Seeds de desarrollo y QA

Los seeds de esta tabla escriben (y algunos borran) datos: solo corren contra una PostgreSQL local y descartable. Las guardas están en `Backend/scripts/guards/localDatabase.ts` y se prueban en `tests/unit/scripts/localDatabase.guard.test.ts`.

| Script | Qué carga | Autoriza el destino |
|---|---|---|
| `seed:core` | 8 usuarios con IDs fijos y 4 inmobiliarias. Las contraseñas son aleatorias en cada ejecución y no se imprimen: esas cuentas no sirven para iniciar sesión | `SEED_EXPECT_DB` |
| `seed:personas` | Personas de ejemplo | `SEED_EXPECT_DB` |
| `seed:lrv` | Fracciones, lotes, reservas y ventas (no es idempotente) | `SEED_EXPECT_DB` |
| `seed:qa` | Datos de la [Guía de QA](../qa/preparacion-entorno-qa.md). Con `--base` corre antes los tres anteriores | `QA_DB_NAME` (de `.env.qa`) |
| `qa:api` | No siembra: restaura lo que modifica durante el chequeo | `QA_DB_NAME` (de `.env.qa`) |

`seed:staging` no está en esta tabla: tiene sus propias guardas y procedimiento ([dataset demo de staging](../cloud/g4/dataset-demo-staging.md)). Tampoco `admin:inicializar`, que crea el primer administrador en una base sin ninguno operativo ([runbook](../cloud/inicializacion-administrador.md)): se rechaza en una base de desarrollo que ya tenga uno, como `federala_dev`.

Antes de crear el cliente Prisma, y otra vez antes de la primera escritura, cada script comprueba:

1. Que no se ejecuta en un runtime desplegado: rechaza `NODE_ENV=production`, `K_SERVICE` y `CLOUD_RUN_JOB`. `NODE_ENV` no autoriza nada por sí solo.
2. Que `DATABASE_URL` es PostgreSQL en `localhost`, `127.0.0.1` o `[::1]`, sin otros parámetros que `schema`, y con `dev`, `qa`, `local`, `test` o `ci` como palabra en el nombre de la base (`federala_dev`, `federala_qa`).
3. Que la variable de autorización (`SEED_EXPECT_DB` o `QA_DB_NAME`) nombra exactamente esa base.
4. Que `DIRECT_URL`, si está definida, apunta al mismo host, puerto y base.
5. Ya conectado: que `current_database()` es la base autorizada y que el servidor no es un servicio administrado (Cloud SQL, AlloyDB, RDS, Azure, Supabase, Neon).

No hay ninguna variable que desactive estas comprobaciones. `SEED_RESET=1` solo elige el modo con borrado y pasa por las mismas guardas. Los mensajes de rechazo no muestran la URL, las credenciales ni el host remoto.

Si no definís las variables, los seeds leen `Backend/.env`, que apunta a la base compartida del equipo, y abortan sin conectarse. Definí `DATABASE_URL` y `DIRECT_URL` hacia la base local. Si dejás `DIRECT_URL` sin definir, se toma la de `Backend/.env` y el seed se rechaza.

bash, desde `Backend/` (con la base `db` de Compose publicada en `127.0.0.1:5432`):

```bash
export DATABASE_URL="postgresql://<usuario>:<contraseña>@127.0.0.1:5432/federala_dev?schema=public"
export DIRECT_URL="$DATABASE_URL"
SEED_EXPECT_DB=federala_dev npm run seed:core
```

PowerShell:

```powershell
$env:DATABASE_URL = "postgresql://<usuario>:<contraseña>@127.0.0.1:5432/federala_dev?schema=public"
$env:DIRECT_URL = $env:DATABASE_URL
$env:SEED_EXPECT_DB = "federala_dev"; npm run seed:core
```

`seed:core` busca cada cuenta por email. Si ya existe con el ID esperado, actualiza usuario, rol, inmobiliaria y contraseña, y la deja activa; si existe con otro ID, aborta sin cambiarla. La contraseña nueva es aleatoria **en cada ejecución**, a propósito: así una base local cargada antes con las contraseñas fijas que estaban versionadas deja de aceptarlas. No afecta las cuentas de `seed:qa` (otros emails), y `seed:qa -- --base` también rota esas 8 cuentas cada vez que corre. Ningún flujo del repositorio usa sus contraseñas.

Para iniciar sesión en local, usá las cuentas de `seed:qa`, cuyas contraseñas están solo en `Backend/.env.qa`.

## PostgreSQL 17 y volúmenes anteriores

El entorno objetivo es PostgreSQL 17, la versión de Cloud SQL en staging. El CI, los tests de integración, la base QA y el servicio `db` de `docker-compose.yml` usan `postgres:17`.

PostgreSQL no puede abrir un directorio de datos creado por otra versión major. El volumen que usaba `db` (`postgres_data`) fue inicializado por PostgreSQL 14, así que **no se reutiliza**:

- `db` usa ahora un volumen nuevo, `postgres17_data`. Al levantarlo por primera vez la base está vacía: el backend aplica las migraciones al arrancar y después se cargan los seeds.
- El volumen anterior queda en el disco sin cambios. `docker-compose.yml` ya no lo declara, así que `docker compose down -v` no lo borra. Su nombre lleva como prefijo el proyecto de Compose (la carpeta del repositorio), por ejemplo `utn-ds25-grupo01_postgres_data`. Confirmalo con `docker volume ls`.
- En el `.env` de la raíz usá un nombre de base marcado como de desarrollo (por ejemplo `POSTGRES_DB=federala_dev`): los seeds rechazan las bases sin marca. `POSTGRES_*` solo se aplica al crear un volumen vacío.

Para levantar el entorno nuevo alcanza con `docker compose up --build`. Si en la base de PostgreSQL 14 no hay nada que conservar (los datos de desarrollo se regeneran con los seeds), no hace falta nada más.

Para **conservar datos** del volumen anterior, exportalos con un PostgreSQL 14 temporal e importalos en la base nueva **antes** de levantar el backend, que si no aplica las migraciones sobre la base vacía. Reemplazá `<usuario>` y `<base>` por los `POSTGRES_USER` y `POSTGRES_DB` con los que se creó el volumen anterior, y guardá el archivo fuera del repositorio:

```bash
# 1. PostgreSQL 14 temporal sobre el volumen anterior, sin publicar puertos
docker run -d --name fed-pg14-export -v utn-ds25-grupo01_postgres_data:/var/lib/postgresql/data postgres:14-alpine
docker exec fed-pg14-export pg_dump -U <usuario> -d <base> -Fc -f /tmp/dev.dump
docker cp fed-pg14-export:/tmp/dev.dump "$HOME/federala-dev-pg14.dump"
docker rm -f fed-pg14-export        # borra el contenedor temporal, no el volumen

# 2. Solo la base nueva e importación
docker compose up -d --wait db
docker cp "$HOME/federala-dev-pg14.dump" grupo01_db:/tmp/dev.dump
docker exec grupo01_db pg_restore -U <usuario> -d <base nueva> --no-owner /tmp/dev.dump

# 3. Resto del entorno; el backend aplica las migraciones que falten
docker compose up -d
```

Borrar el volumen anterior es irreversible. Hacelo solo cuando hayas comprobado que no lo necesitás: `docker volume rm utn-ds25-grupo01_postgres_data`.

## Problemas comunes

- Revisar URLs de PostgreSQL si Prisma no conecta.
- Si falla la API, revisar `API_PROXY_TARGET` y los puertos 5173/3000.
- Si toda escritura, incluido el login, responde `403 CSRF_REJECTED`: se está entrando por un origen distinto de `http://localhost:5173`.
- Si el login responde bien pero la siguiente solicitud da `401`: el navegador descartó la cookie. Falta `SESSION_COOKIE_INSECURE_LOCAL=true` en `Backend/.env`.
- El proceso web ya no dispara expiraciones; si hace falta correrlas, usar el job one-shot (no contra producción para pruebas).
