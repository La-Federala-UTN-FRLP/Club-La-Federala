# Preparación del entorno QA local

Entorno **local y descartable** para ejecutar la Guía de QA funcional (épica #271, Functional QA & UX): PostgreSQL 17 en Docker (la versión de Cloud SQL), migraciones, datos de prueba (`seed:qa`) y un chequeo automático de permisos, aislamiento y sesión (`qa:api`).

> **Nunca uses la base Supabase compartida de `Backend/.env` para QA.** Las pruebas crean, modifican y borran datos (bajas de inmobiliarias, usuarios desactivados, reservas de prueba). Todo lo de esta guía usa `Backend/.env.qa`, que apunta a `127.0.0.1:5433`. `seed:qa`, `qa:api` y los seeds base (`seed:core`, `seed:personas`, `seed:lrv`) abortan antes de escribir si la base no es una PostgreSQL local y descartable o no es la autorizada (`QA_DB_NAME`, o `SEED_EXPECT_DB` para los seeds base). Detalle en [Seeds de desarrollo y QA](../development/setup-local.md#seeds-de-desarrollo-y-qa). Corré los seeds base a través de `npm run seed:qa -- --base`, que les pasa la base QA ya verificada.

## Requisitos

- Docker Desktop iniciado.
- Node.js y las dependencias del backend instaladas (`cd Backend && npm ci`).
- `Backend/.env.qa` (no versionado). Para crearlo, copiá `Backend/.env.qa.example` y completá los `<...>` con valores aleatorios: la contraseña de la base y las `QA_PASS_*`. Si tu `.env.qa` es anterior a D4.2A, quitá `JWT_SECRET` y `JWT_EXPIRES_IN`, agregá `SESSION_COOKIE_INSECURE_LOCAL=true` y volvé a correr `npm run seed:qa`: las contraseñas guardadas con bcrypt ya no sirven.

### Storage desactivado

`.env.qa` usa valores dummy de `SUPABASE_*` a propósito. El backend arranca porque el cliente de Storage es lazy, pero **no hay storage**: subir, sustituir, firmar URL o purgar archivos responde `500`. Los archivos del seed son solo metadata. Desde la integración de Google Cloud Storage (PR #352), el proveedor se elige con `STORAGE_PROVIDER`. En `.env.qa` no se define, así que queda el default `supabase` con los valores dummy: no hace falta configurar GCS para QA local. Además, la purga ahora responde 500 y conserva la fila si falla el storage, así que en este entorno purgar un archivo como ADMIN da 500 (no es un bug).

Se decidió no apuntar QA al bucket de Supabase del equipo: las rutas de storage son `lote-{id}/…` y los IDs de la base local coinciden con los reales, así que una subida o un purge desde QA podría pisar o borrar archivos compartidos. Los casos DOC que necesitan el binario quedan **BLOCKED** en este entorno.

## Cargar `.env.qa` en la terminal

Los comandos de Prisma y del backend toman las variables del entorno de la terminal, que tienen prioridad sobre `Backend/.env`. Abrí una terminal **solo para QA** y, desde `Backend/`:

bash (Git Bash):

```bash
set -a; . ./.env.qa; set +a
[[ "$DATABASE_URL" =~ @(127\.0\.0\.1|localhost): ]] || echo "⛔ DATABASE_URL no es local: no sigas"
```

PowerShell:

```powershell
Get-Content .env.qa | Where-Object { $_ -match '^\s*[A-Za-z_][A-Za-z0-9_]*\s*=' } | ForEach-Object { $k, $v = $_ -split '=', 2; Set-Item -Path "Env:$($k.Trim())" -Value $v.Trim() }
if ($env:DATABASE_URL -notmatch '@(127\.0\.0\.1|localhost):') { throw "DATABASE_URL no es local" }
```

Las variables quedan cargadas solo en esa terminal. Cerrala al terminar para no correr por error un seed contra otra base.

## Base QA (Docker)

Contenedor `federala-qa-db-pg17` (`postgres:17`), publicado solo en `127.0.0.1:5433`, con el volumen propio `federala-qa-data-pg17`. Los nombres salen de `QA_DB_CONTAINER` y `QA_DB_VOLUME` en `.env.qa`. No usa ni modifica `docker-compose.yml`.

### Si ya tenías la base QA en PostgreSQL 16

El contenedor anterior (`federala-qa-db`) y su volumen (`federala-qa-data`) son de PostgreSQL 16, y PostgreSQL 17 no puede abrir ese directorio de datos. No los reutilices ni los borres para migrar: los datos QA se regeneran con `seed:qa`.

1. En tu `Backend/.env.qa`, cambiá `QA_DB_CONTAINER=federala-qa-db-pg17` y `QA_DB_VOLUME=federala-qa-data-pg17` (como en `.env.qa.example`).
2. Pará el contenedor anterior, que usa el mismo puerto: `docker stop federala-qa-db`. El volumen se conserva.
3. Volvé a cargar `.env.qa` en la terminal y seguí con [Comandos](#comandos) (crear y levantar), [Migrar y seedear](#migrar-y-seedear) y el backend QA.

Cuando ya no lo necesites, borrá el contenedor y el volumen anteriores (irreversible): `docker rm federala-qa-db` y `docker volume rm federala-qa-data`.

### Comandos

Con `.env.qa` cargado:

bash:

```bash
# Crear y levantar (la primera vez)
docker run -d --name "$QA_DB_CONTAINER" -e POSTGRES_USER="$QA_DB_USER" -e POSTGRES_PASSWORD="$QA_DB_PASSWORD" -e POSTGRES_DB="$QA_DB_NAME" -p "127.0.0.1:${QA_DB_PORT}:5432" -v "${QA_DB_VOLUME}:/var/lib/postgresql/data" postgres:17

docker start "$QA_DB_CONTAINER"     # levantar (ya creado)
docker stop "$QA_DB_CONTAINER"      # parar (los datos se conservan)
docker ps --filter name="$QA_DB_CONTAINER"
```

PowerShell:

```powershell
docker run -d --name $env:QA_DB_CONTAINER -e POSTGRES_USER=$env:QA_DB_USER -e POSTGRES_PASSWORD=$env:QA_DB_PASSWORD -e POSTGRES_DB=$env:QA_DB_NAME -p "127.0.0.1:$($env:QA_DB_PORT):5432" -v "$($env:QA_DB_VOLUME):/var/lib/postgresql/data" postgres:17
docker start $env:QA_DB_CONTAINER   # levantar; stop / ps igual, con $env:QA_DB_CONTAINER
```

**Resetear** (borra todos los datos QA). No uses `prisma migrate reset`: con las variables equivocadas borraría otra base. Recreá el contenedor y el volumen y después repetí crear, migrar y seedear:

bash:

```bash
docker rm -f "$QA_DB_CONTAINER" && docker volume rm "$QA_DB_VOLUME"
```

PowerShell:

```powershell
docker rm -f $env:QA_DB_CONTAINER; docker volume rm $env:QA_DB_VOLUME
```

## Migrar y seedear

Con `.env.qa` cargado, desde `Backend/` (los comandos son iguales en bash y en PowerShell):

```bash
npx prisma migrate status          # debe decir: at "127.0.0.1:5433"
npx prisma migrate deploy
npm run seed:qa -- --base          # seeds base (si faltan) + datos QA
```

- `seed:qa` carga `.env.qa` por su cuenta y aborta si la base no es local o no es `QA_DB_NAME`. Con `--base`, los seeds base reciben `SEED_EXPECT_DB` con esa misma base y vuelven a validarla.
- Es idempotente: cada dato se busca por una clave natural (email, `mapId`, `numero`, nombre de archivo) y vuelve a su estado esperado. Correrlo de nuevo restaura los datos QA, pero no borra lo que hayas creado a mano. Para un estado 100 % limpio, reseteá la base.
- `--base` corre `seed:core` y `seed:personas` (idempotentes) y `seed:lrv` solo si falta la Fracción 3, porque `seed:lrv` no es idempotente (falla al crearla de nuevo). No uses `SEED_RESET=1 npm run seed:lrv` en esta base: borra todos los lotes y choca con los archivos, pagos y alquileres que agrega `seed:qa`.
- `seed:qa` reajusta `User_id_seq` al máximo id: `seed:core` lo deja en 15 y el próximo alta de usuario por API chocaría con una cuenta QA.

Verificar que el índice de prioridades exista:

bash:

```bash
docker exec "$QA_DB_CONTAINER" psql -U "$QA_DB_USER" -d "$QA_DB_NAME" -c "SELECT indexname FROM pg_indexes WHERE indexname = 'Prioridad_loteId_activa_key';"
```

PowerShell:

```powershell
docker exec $env:QA_DB_CONTAINER psql -U $env:QA_DB_USER -d $env:QA_DB_NAME -c "SELECT indexname FROM pg_indexes WHERE indexname = 'Prioridad_loteId_activa_key';"
```

## Backend QA (puerto 3001)

Desde `Backend/`. No hace falta cargar `.env.qa`: `--env-file` lo inyecta y tiene prioridad sobre `Backend/.env`. Los comandos son iguales en bash y en PowerShell:

```bash
npm run build
node --env-file=.env.qa dist/server.js
```

Comprobar que `/health` devuelva `200 {"status":"ok"}` (es solo liveness: no valida la base). Después, loguearse con una cuenta QA.

bash:

```bash
curl -i http://localhost:3001/health
```

PowerShell:

```powershell
curl.exe -i http://localhost:3001/health
```

## Frontend contra la base QA

En otra terminal, desde `frontend/`:

bash:

```bash
API_PROXY_TARGET=http://localhost:3001 npm run dev
```

PowerShell:

```powershell
$env:API_PROXY_TARGET = "http://localhost:3001"; npm run dev
```

Abrir http://localhost:5173. `API_PROXY_TARGET` es necesaria: sin ella el proxy de Vite apunta a `:3000` (el backend contra Supabase). El navegador solo ve `/api` en `:5173`, el origen que el backend autoriza fuera de `production`.

## Cuentas QA

Las contraseñas están solo en `Backend/.env.qa` (`QA_PASS_*`), nunca en docs ni en Git.

| Rol | Email | Variable de la contraseña |
|---|---|---|
| ADMINISTRADOR | `qa.admin@federala.test` | `QA_PASS_ADMIN` |
| GESTOR | `qa.gestor@federala.test` | `QA_PASS_GESTOR` |
| INMOBILIARIA A (QA Inmobiliaria A) | `qa.inmo.a@federala.test` | `QA_PASS_INMO_A` |
| INMOBILIARIA B (QA Inmobiliaria B) | `qa.inmo.b@federala.test` | `QA_PASS_INMO_B` |
| TECNICO | `qa.tecnico@federala.test` | `QA_PASS_TECNICO` |
| Auxiliar "usuario desactivado" (GESTOR) | `qa.aux.eliminado@federala.test` | `QA_PASS_AUX_ELIMINADO` |
| Auxiliar "rate limit / cambio de rol" (GESTOR) | `qa.aux.ratelimit@federala.test` | `QA_PASS_AUX_RATELIMIT` |

Los seeds base agregan otras cuentas (`seed:core`) con contraseñas aleatorias que no se imprimen ni se guardan: no sirven para iniciar sesión. Para QA usá las de esta tabla.

## Datos clave → caso de la guía

Los IDs son los de una base recién creada y seedeada en este orden: pueden cambiar si se resetea. Buscá siempre por la clave natural (`mapId` = `Lote{n}-{fracción}`, que coincide con el SVG del mapa, o `numero`).

| Dato clave | Clave natural | ID | Casos |
|---|---|---|---|
| Lote DISPONIBLE (con IMAGEN y PLANO) | `Lote1-4` | 19 | LOT-*, RES-*, PRI-07 |
| Lote DISPONIBLE con deuda | `Lote2-4` | 20 | LOT-04 |
| Lote NO_DISPONIBLE | `Lote3-4` | 21 | LOT-03 |
| Lote VENDIDO (venta ESCRITURADO de A) | `Lote4-4` | 22 | VEN-* |
| Lote RESERVADO (reserva ACTIVA de A) | `Lote5-4` | 23 | RES-* |
| Lote EN_PROMOCION (vigente) | `Lote6-4` | 24 | LOT-* |
| Lote CON_PRIORIDAD CCLF / A / B | `Lote7-4` / `Lote8-4` / `Lote9-4` | 25 / 26 / 27 | PRI-*, PRI-11 |
| Espacio común ("QA Club House") | `Lote10-4` | 28 | LOT-* |
| Lote con alquiler ACTIVO | `Lote11-4` | 29 | LOT-* (ocupación) |
| Lotes de reservas de A (ACEPTADA, RECHAZADA, EXPIRADA, ELIMINADA) | `Lote12-4` … `Lote15-4` | 30–33 | RES-* |
| Lotes de reservas de B (ACTIVA, ACEPTADA, RECHAZADA, EXPIRADA, ELIMINADA) | `Lote16-4` … `Lote20-4` | 34–38 | RES-01, RES-27, GEN-12 |
| Lote con prioridad VENCIDA | `Lote21-4` | 39 | JOB-04 |
| Lote venta INICIADA de A (sin plan) | `Lote22-4` | 40 | VEN-*, PAG-* |
| Lote venta CANCELADA de A | `Lote23-4` | 41 | VEN-* |
| Lote venta CON_BOLETO de B (IMAGEN, PLANO, BOLETO de B) | `Lote25-4` | 42 | DOC-11, GEN-12 |
| Lote venta CON_BOLETO de A (plan y pagos, BOLETO de A) | `Lote26-4` | 43 | PAG-*, DOC-11 |
| Lote con promoción VENCIDA | `Lote27-4` | 44 | JOB-03 |
| Lote con reserva VENCIDA | `Lote28-4` | 45 | JOB-02 |
| Lote sin `mapId` | descripción `[QA] Lote sin mapId` | 46 | MAP-* |
| Lote SIN asociaciones (eliminable) | `Lote1-7` | 47 | LOT-40, LOT-41 |
| Fracciones 4 y 7 | `numero` 4 / 7 | 2 / 3 | LOT-*, MAP-* |
| Inmobiliaria A / B | QA Inmobiliaria A / B | 5 / 6 | aislamiento, ACC-13, INM-09 |
| Reservas de A | `QA-RES-A-{ACTIVA,ACEPTADA,RECHAZADA,EXPIRADA,ELIMINADA}` | 10–14 | RES-* |
| Reservas de B | `QA-RES-B-{…}` | 15–19 | RES-01, RES-27, GEN-12 |
| Reserva ACTIVA vencida | `QA-RES-A-VENCIDA` | 20 | JOB-02 |
| Prioridades ACTIVA CCLF / A / B | `QA-PRI-CCLF` / `QA-PRI-A` / `QA-PRI-B` | 5 / 6 / 7 | PRI-*, PRI-11 |
| Prioridad ACTIVA vencida | `QA-PRI-A-VENCIDA` | 8 | JOB-04 |
| Venta INICIADA de A (sin plan, con co-comprador) | `QA-VEN-A-INICIADA` | 6 | VEN-*, PAG-* (sin plan) |
| Venta CANCELADA / ESCRITURADO de A | `QA-VEN-A-CANCELADA` / `QA-VEN-A-ESCRITURADO` | 7 / 8 | VEN-* |
| Venta CON_BOLETO de A con pagos | `QA-VEN-A-PAGOS` | 9 | PAG-*, VEN-17 |
| Venta CON_BOLETO de B | `QA-VEN-B-BOLETO` | 10 | DOC-11, GEN-12 |
| Plan VIGENTE v2 (anticipo PAGA, cuota PAGO_PARCIAL con recargo, cuota PENDIENTE) | venta 9, versión 2 | 2 | PAG-* |
| Plan REEMPLAZADO v1 | venta 9, versión 1 | 1 | PAG-* |
| Promoción vigente / vencida | lotes 24 / 44 | 2 / 3 | LOT-*, JOB-03 |
| Personas: física, jurídica, cliente de A, cliente de B, propietario, inactiva (de A), inquilino, titular, miembro familiar, co-comprador | DNI `90000001`–`90000009`, CUIT `30900000011` | 21–30 | PER-*, VEN-* |
| Archivos: IMAGEN y PLANO (lote 19), BOLETO de A, IMAGEN, PLANO y BOLETO de B | `qa-*.jpg` / `qa-*.pdf` | 1–6 | DOC-11, DOC-18, DOC-24 |

`npm run seed:qa` imprime esta tabla con los IDs reales de tu base.

**Job de expiraciones (JOB-02..04):** con `.env.qa` cargado, `npm run jobs:expirations` expira la reserva, la promoción y la prioridad vencidas. Para repetir la prueba, volvé a correr `npm run seed:qa`.

## Chequeo automático: `npm run qa:api`

Con la base y el backend QA levantados, desde `Backend/` (igual en bash y en PowerShell):

```bash
# Reiniciar antes el backend QA: los límites del login son en memoria.
npm run qa:api
```

- Ejecuta por HTTP los casos de sesión (ACC-01/02/03/09/12/13/14/15, ACC-05/06, GEN-10), permisos por rol (LOT-04/41, PER-12, RES-14, VEN-17, INM-14, ADM-04/05/07/08/16, DOC-18/24), aislamiento entre inmobiliarias (LOT-03, PER-02/10, RES-01/11/27, PRI-07/11, DOC-11, GEN-12) y errores/transporte (GEN-11/14/15).
- Genera `docs/qa/resultados/api-permisos-<YYYY-MM-DD>.csv` (`ID;Estado;Ambiente;Hallazgo;Evidencia`, UTF-8 con BOM para pegar en Excel) y un `.md` con totales, el detalle de cada subcaso y cada FAIL con prioridad sugerida, pasos y archivo sospechado.
- Restaura todo lo que modifica (inmobiliaria B, cuentas auxiliares, altas temporales) y verifica la restauración al final, aunque falle a mitad de camino. Si la restauración reporta problemas, el comando sale con código 2: corré `npm run seed:qa`.
- Usa Prisma contra la base QA solo para buscar los IDs, verificar que un rechazo no escribió nada y restaurar.
- No imprime credenciales de sesión ni contraseñas.
- **Al terminar, la cuenta `qa.aux.ratelimit@federala.test` queda bloqueada para login durante 15 minutos** (ACC-05/06 se ejecutan al final). Las demás pueden entrar; reiniciar el backend QA la libera.

Elecciones de implementación: `fetch` nativo de Node y `dotenv`/`argon2` que ya tiene el backend, sin dependencias nuevas. La carga de `.env.qa` la hace cada script (`seed:qa`, `qa:api`); para la CLI de Prisma y el backend se usa la carga en la terminal (bash o PowerShell) o `node --env-file`.
