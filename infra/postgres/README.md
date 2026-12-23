# Inicialización de PostgreSQL de producción

Roles, privilegios y credenciales de la base `federala_production` en la instancia `federala-prod-db` (proyecto `cclf-produccion`, IP privada `10.60.0.3`, sin IP pública). Complementa el stack de Terraform de [`infra/terraform/environments/prod`](../terraform/environments/prod/README.md), que crea la instancia y la base pero no los roles ni las contraseñas.

| Parte | Estado |
|---|---|
| Scripts SQL y punto de entrada del Job (este directorio) | **Implementado**, sin ejecutar contra producción |
| Ensayo local con Docker | Primera ejecución: roles, contraseñas, conexiones y migraciones Prisma confirmados. Segunda ejecución: no confirmada; causa desconocida |
| Recursos de Terraform adicionales (API de Cloud Run y cuenta del Job) | **Escritos en `locals.tf`**, no aplicados. El diff agrega solo esos dos |
| Job temporal, secreto administrativo y carga de secretos | **Procedimiento preparado**, ninguna operación ejecutada en GCP |

## Archivos

| Archivo | Qué hace |
|---|---|
| [`bootstrap.sql`](bootstrap.sql) | Crea `federala_migrate` y `federala_app` sin contraseña y fija los privilegios de la base, del esquema `public`, de los objetos y los privilegios por defecto. Es idempotente: no cambia contraseñas, propietarios ni límites de roles existentes, y aborta si un rol tiene atributos o membresías administrativas. |
| [`verify-pre-prisma.sql`](verify-pre-prisma.sql) | Controles anteriores a las migraciones: roles, atributos, membresías, privilegios, privilegios por defecto, TLS, `password_encryption` y `max_connections`. Además hace pruebas funcionales dentro de una transacción que siempre se revierte. |
| [`verify-post-prisma.sql`](verify-post-prisma.sql) | Incluye los controles anteriores y agrega los de las migraciones aplicadas, la propiedad de los objetos, el CRUD de `federala_app` sobre cada tabla y el aislamiento de `_prisma_migrations`. |
| [`job-entrypoint.sh`](job-entrypoint.sh) | Punto de entrada del Cloud Run Job, con los modos `bootstrap`, `verify-pre`, `verify-post`, `set-passwords` y `check-logins`. Nunca imprime secretos. |
| [`.gitattributes`](.gitattributes) | Fuerza LF en `.sh` y `.sql`: el paquete se ejecuta en Linux aunque la copia local use `core.autocrlf=true`. |

Ninguno contiene contraseñas, URLs con credenciales ni valores por defecto.

## Modelo de permisos

| Privilegio | `federala_migrate` | `federala_app` | `PUBLIC` |
|---|---|---|---|
| `SUPERUSER`, `CREATEROLE`, `CREATEDB`, `REPLICATION`, `BYPASSRLS` | No | No | — |
| Miembro de `cloudsqlsuperuser` u otro rol | No | No | — |
| `CONNECT` sobre `federala_production` | Sí | Sí | **No** (revocado) |
| `TEMPORARY` sobre la base | No | No | **No** (revocado) |
| `CREATE` sobre la base (crear esquemas) | No, salvo decisión ([ver riesgos](#riesgos-y-decisiones-pendientes)) | No | No |
| `USAGE` sobre `public` | Sí | Sí | **No** (revocado) |
| `CREATE` sobre `public` | Sí | No | No |
| Dueño de tablas, tipos, secuencias e índices | Sí, los crea al migrar | No | — |
| `SELECT`, `INSERT`, `UPDATE`, `DELETE` sobre las tablas | Sí (dueño) | Sí, por privilegios por defecto | No |
| `TRUNCATE`, `REFERENCES`, `TRIGGER`, `MAINTAIN` | Sí (dueño) | No | No |
| `USAGE`, `SELECT` sobre las secuencias | Sí (dueño) | Sí, por privilegios por defecto | No |
| `_prisma_migrations` | Dueño | **Ninguno** | Ninguno |
| `EXECUTE` sobre funciones nuevas | Sí (dueño) | No | **No** (privilegio por defecto revocado) |
| Límite de conexiones del rol | 3 | 30 | — |

Por qué cada privilegio:

- **`federala_app`** necesita `UPDATE` también por los `SELECT … FOR UPDATE` del backend, y `DELETE` por los borrados físicos. Necesita `USAGE` sobre las secuencias porque los `autoincrement()` de Prisma usan `nextval`.
- **Enums:** los tipos conservan el `USAGE` de `PUBLIC`, que es el comportamiento de PostgreSQL, así que `federala_app` puede usar los enums de las migraciones.
- **Límite de 30 conexiones:** cubre 5 conexiones de Prisma por instancia del backend más las del Job de vencimientos. El máximo de instancias de Cloud Run (T8) debe respetarlo.
- **`_prisma_migrations`:** los privilegios por defecto le otorgan DML a `federala_app` cuando Prisma crea la tabla en la primera migración. Por eso `bootstrap.sql` se vuelve a ejecutar después de migrar, y antes de desplegar el backend.

## Orden con las etapas siguientes

| Paso | Qué | Dónde |
|---|---|---|
| 1 | Inicialización de PostgreSQL: `bootstrap` y `verify-pre` | Este procedimiento, fase A |
| 2 | Carga de secretos y contraseñas de los roles: `set-passwords` y `check-logins` | Este procedimiento, fase A |
| 3 | Publicación de las imágenes `api` y `migrate` en `federala-backend` | CD de producción (T12) o publicación manual revisada |
| 4 | Configuración del Job de migraciones: identidad `federala-prod-migrate`, `DATABASE_URL` y `DIRECT_URL` desde `database-url-migrate` | T8 |
| 5 | `prisma migrate deploy` | Job de migraciones |
| 6 | `bootstrap` otra vez y `verify-post` | Este procedimiento, fase B |
| 7 | Despliegue del backend con `database-url-app` y `jwt-secret` | T8 y siguientes |

El backend no se despliega si el paso 6 falla.

## Recursos necesarios

### Terraform (aplicado)

Dos cambios en `infra/terraform/environments/prod/locals.tf`, que se aplicaron antes de la fase A. Según la auditoría A3.3.2 (22/12/2026), la cuenta `federala-prod-pg-bootstrap` y la API de Cloud Run están aprovisionadas. Lo temporal (Job, secreto administrativo y permisos) sigue fuera de Terraform, y la [fase B](#7-migraciones-posteriores-y-fase-b) está pendiente. Ese plan era de **2 recursos a crear**:

```hcl
# services: la API de Cloud Run hace falta para el Job temporal (y para T8).
"run.googleapis.com",

# service_accounts: identidad propia del Job, sin roles permanentes.
"federala-prod-pg-bootstrap" = {
  display_name = "Federala prod - Bootstrap PostgreSQL"
  description  = "Identidad del Cloud Run Job temporal que inicializa y verifica los roles de PostgreSQL de producción."
}
```

- **Diff de `locals.tf`:** solo entran `run.googleapis.com` en `services` y la cuenta `federala-prod-pg-bootstrap` en `service_accounts`. No agrega roles IAM ni otros recursos. El resto del archivo ya corresponde a los recursos productivos aplicados.
- **Por qué en Terraform:** la cuenta de servicio es permanente, barata y reutilizable para la fase B o una reverificación. Sin roles no tiene efecto. La API de Cloud Run se necesita igual en T8.
- **Lo que no va en Terraform:** el Job, el secreto administrativo y los permisos temporales. Existen pocas horas, se crean y borran con comandos documentados, y meterlos en Terraform obligaría a dos `apply` adicionales solo para crearlos y quitarlos.
- **Identidades que no se usan:** no se reutiliza `federala-prod-web` ni `federala-prod-migrate`, y ninguna recibe privilegios administrativos de PostgreSQL.

### Temporales (fuera de Terraform)

| Recurso | Para qué | Vida |
|---|---|---|
| Secreto `pg-bootstrap-admin` (replicación en `southamerica-east1`) | Contraseña temporal de `postgres` para el Job | Desde la fase A hasta la limpieza |
| `roles/secretmanager.secretAccessor` de `federala-prod-pg-bootstrap` sobre `pg-bootstrap-admin` | `PGPASSWORD` del Job | Ídem, se borra con el secreto |
| `roles/secretmanager.secretAccessor` de `federala-prod-pg-bootstrap` sobre `database-url-app` y `database-url-migrate` | Modos `set-passwords` y `check-logins` | **Solo esas dos ejecuciones** |
| Cloud Run Job `federala-prod-pg-bootstrap` | Ejecutar los scripts desde la VPC | Hasta la limpieza |

Permisos de la persona que opera: crear, ejecutar y borrar Jobs de Cloud Run; `iam.serviceAccounts.actAs` sobre `federala-prod-pg-bootstrap`; crear y borrar secretos y administrar sus políticas; `cloudsql.users.update` y `cloudsql.instances.get`; leer logs de Cloud Run.

## Diseño del Job temporal

| Aspecto | Valor | Motivo |
|---|---|---|
| Nombre | `federala-prod-pg-bootstrap`, `southamerica-east1` | Misma región que la subred |
| Imagen | `postgres:17.X-bookworm` oficial, **fijada por digest** | Trae `psql` 17, `bash`, `base64`, `tar` y `sha256sum`. No se construye ninguna imagen propia |
| Identidad | `federala-prod-pg-bootstrap` | Exclusiva. Solo lee los secretos indicados, mientras dura cada paso |
| Red | Direct VPC egress en `federala-prod-vpc` / `federala-prod-subnet`, `private-ranges-only` | Llega a `10.60.0.3`; el resto del tráfico no pasa por la VPC |
| Ejecución | 1 tarea, paralelismo 1, `max-retries=0`, `task-timeout=300s`, 1 vCPU, 512 MiB | Una sola ejecución por modo, sin reintentos automáticos que repitan efectos |
| Conexión | `psql` con `PGSSLMODE=verify-ca` y la CA de la instancia | TLS obligatorio con verificación de la CA. La IP no figura en el certificado, así que no se usa `verify-full` |
| Credencial | `PGPASSWORD` desde `pg-bootstrap-admin`, con la versión fijada | Nunca en la imagen, los argumentos ni la configuración visible |

**Transporte de los scripts.** Desde un commit revisado se arma un `tar.gz` solo con los cuatro archivos que ejecuta el Job: `job-entrypoint.sh`, `bootstrap.sql`, `verify-pre-prisma.sql` y `verify-post-prisma.sql`. Va en base64 en `PG_BUNDLE_B64`, que no es secreta porque los scripts no contienen credenciales. El comando del contenedor lo descomprime en `/tmp/pg` y ejecuta `job-entrypoint.sh`, que registra el SHA-256 de cada script en los logs para compararlo con el commit. No hace falta construir ni publicar imágenes, ni crear un bucket.

Ese paquete mide unos 12,7 KB en base64. Cloud Run admite hasta 32 KB por variable de entorno ([cuotas](https://docs.cloud.google.com/run/quotas): *Maximum variable length*, 32 Kb por variable; la guía de variables de entorno de servicios fija el mismo tope en 32 Ko). 12,7 KB entra en ese límite. `PG_SERVER_CA_B64` viaja en otra variable y también queda por debajo. No se empaqueta el directorio completo: `README.md` y `ensayo-local.sh` lo llevan a unos 28 KB, y un crecimiento del README podría pasar los 32 KB.

**Logs.** La salida de `psql` va a Cloud Logging. Los scripts solo imprimen nombres de roles, privilegios, conteos y resultados PASS/FAIL. `set-passwords` envía a PostgreSQL el verificador SCRAM calculado por `psql` (`\password`), nunca la contraseña en texto plano: aunque falle, no puede aparecer en los logs del servidor.

## Ensayo local (antes de producción)

Reproduce las condiciones de Cloud SQL con Docker: el usuario administrativo no es superusuario y la base pertenece a `cloudsqlsuperuser`. Valida los scripts, el comportamiento de `\password` sin terminal, la reejecución y `prisma migrate deploy` con los roles reales. No usa datos reales ni toca staging o producción.

```bash
# Contraseñas locales descartables, solo en variables de esta terminal.
gen_secret() { python3 -c 'import secrets, sys; sys.stdout.write(secrets.token_urlsafe(48))'; }
export PGPASSWORD=$(gen_secret)
LOCAL_SUPER=$(gen_secret) APP_PW=$(gen_secret) MIGRATE_PW=$(gen_secret)

docker network create fed-pg-ensayo
docker run -d --name fed-pg-ensayo --network fed-pg-ensayo -e POSTGRES_PASSWORD="$LOCAL_SUPER" postgres:17-bookworm
sleep 5   # o esperar a pg_isready

# Simulación de Cloud SQL.
docker exec -i fed-pg-ensayo psql -U postgres -v ON_ERROR_STOP=1 -v pw="$PGPASSWORD" <<'SQL'
CREATE ROLE cloudsqlsuperuser NOLOGIN CREATEROLE CREATEDB;
CREATE ROLE admin_ensayo LOGIN CREATEROLE IN ROLE cloudsqlsuperuser PASSWORD :'pw';
CREATE DATABASE federala_production OWNER cloudsqlsuperuser;
SQL

ensayo() {   # ensayo <modo> [variables adicionales -e ...]
  local mode=$1; shift
  docker run --rm -i --network fed-pg-ensayo -v "$PWD/infra/postgres:/pg:ro" \
    -e PGHOST=fed-pg-ensayo -e PGPORT=5432 -e PGDATABASE=federala_production -e PGUSER=admin_ensayo \
    -e PGPASSWORD -e PG_LOCAL_REHEARSAL=yes "$@" \
    --entrypoint bash postgres:17-bookworm /pg/job-entrypoint.sh "$mode"
}

export DATABASE_URL_APP="postgresql://federala_app:${APP_PW}@fed-pg-ensayo:5432/federala_production?schema=public&sslmode=require&connection_limit=5"
export DATABASE_URL_MIGRATE="postgresql://federala_migrate:${MIGRATE_PW}@fed-pg-ensayo:5432/federala_production?schema=public&sslmode=require"

ensayo bootstrap
ensayo bootstrap          # la segunda ejecución no debe cambiar nada
ensayo verify-pre
ensayo set-passwords -e PG_ALLOW_SET_PASSWORDS=yes -e DATABASE_URL_APP -e DATABASE_URL_MIGRATE
ensayo check-logins -e DATABASE_URL_APP -e DATABASE_URL_MIGRATE

# Migraciones con la imagen real y el rol federala_migrate (sin TLS solo en el ensayo).
docker build --target migrate -t federala-migrate:ensayo Backend
export MIGRATE_LOCAL="postgresql://federala_migrate:${MIGRATE_PW}@fed-pg-ensayo:5432/federala_production?schema=public&sslmode=disable"
docker run --rm --network fed-pg-ensayo -e DATABASE_URL="$MIGRATE_LOCAL" -e DIRECT_URL="$MIGRATE_LOCAL" federala-migrate:ensayo

ensayo bootstrap
ensayo verify-post

docker rm -f fed-pg-ensayo && docker network rm fed-pg-ensayo
unset PGPASSWORD LOCAL_SUPER APP_PW MIGRATE_PW DATABASE_URL_APP DATABASE_URL_MIGRATE MIGRATE_LOCAL
```

Resultado registrado:

- **Primera ejecución:** confirmó la creación de los roles, las contraseñas, las conexiones con ambos usuarios y las migraciones Prisma.
- **Segunda ejecución:** no pudo confirmarse. La causa del fallo es desconocida. `verify-post` no queda validado de punta a punta.

Queda abierto para otra pasada local: `verify-post` y el cierre completo de la segunda ejecución. La prueba del backend con `DATABASE_URL_APP` sigue siendo opcional.

## Procedimiento productivo

> **No ejecutado en GCP.** Requiere el diff de Terraform aplicado y una ventana acordada. La segunda ejecución local no está confirmada. Se ejecuta desde **Cloud Shell (bash)**. Para generar y cargar valores desde Windows hay una [alternativa en PowerShell](#alternativa-en-powershell-para-generar-y-cargar-valores).

La inicialización, las migraciones posteriores y la limpieza son bloques distintos. La recuperación solo se usa más adelante:

| Bloque | Cuándo | Qué incluye |
|---|---|---|
| [Inicialización](#6-inicialización-fase-a) | Antes de cualquier migración en producción | Credenciales, secreto administrativo, Job, `bootstrap`, `verify-pre`, `set-passwords`, `check-logins`, y el retiro del acceso a las URLs |
| [Migraciones posteriores](#7-migraciones-posteriores-y-fase-b) | Después, en otro momento | `prisma migrate deploy` lo hace el Job de migraciones (T8/T12), no este Job. Luego este Job repite `bootstrap` y corre `verify-post` |
| [Limpieza](#8-limpieza) | Al cerrar la ventana, o al terminar la fase A si la fase B no es el mismo día | Borra el Job, el permiso y el secreto administrativo, y deja `postgres` con una contraseña que nadie conserva |
| [Recuperación](#9-recuperación-futura-del-acceso-administrativo) | Solo si más adelante hace falta un administrador | Repite el secreto, la contraseña de `postgres` y el Job; termina otra vez en la limpieza |

### 0. Sesión segura

```bash
set +o history          # los comandos no quedan en el historial
unset HISTFILE
umask 077
P=cclf-produccion R=southamerica-east1 I=federala-prod-db
DB_HOST=10.60.0.3 DB_NAME=federala_production
BOOT_SA="federala-prod-pg-bootstrap@$P.iam.gserviceaccount.com"
WORK=$(mktemp -d)
```

Reglas para toda la sesión:

- Los valores sensibles viven solo en variables de esta terminal.
- Nunca se imprimen, ni se pasan como argumentos de procesos externos, ni se escriben en archivos.
- `printf` y las funciones de `bash` son internas del shell, así que no crean procesos con argumentos visibles.
- No activar `set -x`.

### 1. Generar credenciales

```bash
gen_secret() { python3 -c 'import secrets, sys; sys.stdout.write(secrets.token_urlsafe(48))'; }
ADMIN_PW=$(gen_secret) APP_PW=$(gen_secret) MIGRATE_PW=$(gen_secret) JWT_SECRET=$(gen_secret)
```

- **Contenido:** cada valor tiene 48 bytes aleatorios del generador criptográfico del sistema, en base64url: 64 caracteres de `A-Z a-z 0-9 - _`.
- **Codificación URL:** esos caracteres son "no reservados" en las URL, así que no necesitan codificarse. `job-entrypoint.sh` rechaza cualquier contraseña fuera de ese alfabeto. Si alguna vez se usara otro alfabeto, cada contraseña se codificaría antes de armar la URL:
  ```bash
  printf '%s' "$valor" | python3 -c 'import sys, urllib.parse; sys.stdout.write(urllib.parse.quote(sys.stdin.read(), safe=""))'
  ```
- **`jwt-secret`:** 64 caracteres, por encima del mínimo de 32 que exige el backend en producción.

### 2. Contraseña administrativa temporal

```bash
gcloud secrets create pg-bootstrap-admin --project="$P" \
  --replication-policy=user-managed --locations="$R" \
  --labels=environment=production,component=pg-bootstrap,lifecycle=temporary

# Carga exacta por entrada estándar, sin salto de línea final. Imprime solo el nombre de la versión.
add_version() { printf '%s' "$2" | gcloud secrets versions add "$1" --project="$P" --data-file=- --format='value(name)'; }
add_version pg-bootstrap-admin "$ADMIN_PW"

# Cambia la contraseña de postgres por la API de Cloud SQL. El token y la contraseña viajan por
# descriptores de archivo (process substitution), no por argumentos ni archivos en disco.
set_postgres_password() {
  local op
  op=$(curl -sS --fail-with-body -X PUT \
         "https://sqladmin.googleapis.com/v1/projects/$P/instances/$I/users?name=postgres" \
         -H @<(printf 'Authorization: Bearer %s\n' "$(gcloud auth print-access-token)") \
         -H 'Content-Type: application/json' \
         --data-binary @<(printf '{"name":"postgres","password":"%s"}' "$1") \
       | jq -r '.name') || return 1
  gcloud sql operations wait "$op" --project="$P" --timeout=300
}
set_postgres_password "$ADMIN_PW"

gcloud secrets add-iam-policy-binding pg-bootstrap-admin --project="$P" \
  --member="serviceAccount:$BOOT_SA" --role=roles/secretmanager.secretAccessor --condition=None
```

`postgres` es el único usuario que se toca por la API. `federala_app` y `federala_migrate` no se crean ni se modifican por la API, porque los usuarios creados por la API reciben `cloudsqlsuperuser`.

### 3. Cargar los secretos definitivos

```bash
APP_URL="postgresql://federala_app:${APP_PW}@${DB_HOST}:5432/${DB_NAME}?schema=public&sslmode=require&connection_limit=5"
MIGRATE_URL="postgresql://federala_migrate:${MIGRATE_PW}@${DB_HOST}:5432/${DB_NAME}?schema=public&sslmode=require"
add_version database-url-app "$APP_URL"
add_version database-url-migrate "$MIGRATE_URL"
add_version jwt-secret "$JWT_SECRET"
```

- **Versiones:** anotar los nombres que se imprimen (`…/versions/N`). Cloud Run las fija por número.
- **`DIRECT_URL`:** el Job de migraciones toma `DATABASE_URL` y `DIRECT_URL` de la misma versión de `database-url-migrate`, porque las dos apuntan a la misma base con el mismo rol.
- **Parámetros de las URLs:**
  - `sslmode=require`: TLS obligatorio (ver [identidad del servidor](#tls-e-identidad-del-servidor)).
  - `connection_limit=5`: pool de Prisma por instancia del backend.
  - `schema=public`: explícito.

### 4. Paquete, CA e imagen

En una copia del repositorio posicionada en el **commit revisado** que contiene `infra/postgres`, con Git Bash o Linux, y subida a Cloud Shell si hace falta:

```bash
git archive --format=tar "$COMMIT" \
  infra/postgres/job-entrypoint.sh \
  infra/postgres/bootstrap.sql \
  infra/postgres/verify-pre-prisma.sql \
  infra/postgres/verify-post-prisma.sql \
  | gzip -n > pg-bundle.tar.gz
sha256sum pg-bundle.tar.gz          # anotarlo; el base64 debe seguir cerca de 12,7 KB
```

En Cloud Shell:

```bash
CA_B64=$(gcloud sql instances describe "$I" --project="$P" --format='value(serverCaCert.cert)' | base64 -w0)
PSQL_IMAGE="docker.io/library/postgres@sha256:<digest verificado de postgres:17.X-bookworm>"

cat > "$WORK/job-env.yaml" <<EOF
PGHOST: "$DB_HOST"
PGPORT: "5432"
PGDATABASE: "$DB_NAME"
PGUSER: "postgres"
PG_MODE: "verify-pre"
PG_SERVER_CA_B64: "$CA_B64"
PG_BUNDLE_B64: "$(base64 -w0 pg-bundle.tar.gz)"
EOF
```

El archivo de variables no contiene secretos: el certificado de la CA es público y los scripts no tienen credenciales.

### 5. Crear el Job

```bash
gcloud run jobs create federala-prod-pg-bootstrap --project="$P" --region="$R" \
  --image="$PSQL_IMAGE" \
  --service-account="$BOOT_SA" \
  --network=federala-prod-vpc --subnet=federala-prod-subnet --vpc-egress=private-ranges-only \
  --tasks=1 --parallelism=1 --max-retries=0 --task-timeout=300s \
  --cpu=1 --memory=512Mi \
  --env-vars-file="$WORK/job-env.yaml" \
  --set-secrets=PGPASSWORD=pg-bootstrap-admin:1 \
  --labels=environment=production,component=pg-bootstrap,lifecycle=temporary \
  --command=/bin/bash \
  --args='-c,set -euo pipefail; mkdir -p /tmp/pg; printf %s "$PG_BUNDLE_B64" | base64 -d | tar -xz -C /tmp/pg; exec bash /tmp/pg/infra/postgres/job-entrypoint.sh "$PG_MODE"'

run_job() {   # run_job <modo> [VAR=valor,...]  (sin secretos)
  gcloud run jobs execute federala-prod-pg-bootstrap --project="$P" --region="$R" --wait \
    --update-env-vars="PG_MODE=$1${2:+,$2}"
}
job_logs() {
  gcloud logging read 'resource.type="cloud_run_job" AND resource.labels.job_name="federala-prod-pg-bootstrap"' \
    --project="$P" --freshness=30m --order=asc --format='value(textPayload)'
}
```

### 6. Inicialización (fase A)

```bash
run_job bootstrap && job_logs
run_job verify-pre && job_logs      # todos los controles en PASS; revisar max_connections

# Acceso temporal a las URLs, solo para estas dos ejecuciones.
for s in database-url-app database-url-migrate; do
  gcloud secrets add-iam-policy-binding "$s" --project="$P" \
    --member="serviceAccount:$BOOT_SA" --role=roles/secretmanager.secretAccessor --condition=None
done
gcloud run jobs update federala-prod-pg-bootstrap --project="$P" --region="$R" \
  --update-secrets=DATABASE_URL_APP=database-url-app:<N>,DATABASE_URL_MIGRATE=database-url-migrate:<N>

run_job set-passwords PG_ALLOW_SET_PASSWORDS=yes && job_logs
run_job check-logins && job_logs    # PASS federala_app y federala_migrate con TLS

# Se retira el acceso apenas termina.
gcloud run jobs update federala-prod-pg-bootstrap --project="$P" --region="$R" \
  --remove-secrets=DATABASE_URL_APP,DATABASE_URL_MIGRATE
for s in database-url-app database-url-migrate; do
  gcloud secrets remove-iam-policy-binding "$s" --project="$P" \
    --member="serviceAccount:$BOOT_SA" --role=roles/secretmanager.secretAccessor
done
```

Cada modo falla con un código distinto de 0 ante el primer error. Si un modo falla, no se avanza: se revisan los logs, se corrige y se repite el mismo modo.

La fase A termina aquí. No incluye migraciones Prisma ni la limpieza.

### 7. Migraciones posteriores y fase B

`prisma migrate deploy` no forma parte de este Job ni de estos comandos. Lo ejecuta el Job de migraciones, con la identidad `federala-prod-migrate` y la versión anotada de `database-url-migrate` en `DATABASE_URL` y `DIRECT_URL`. El orden está en [Orden con las etapas siguientes](#orden-con-las-etapas-siguientes), pasos 3 a 5.

Cuando ese despliegue termina sin error, y el Job de bootstrap sigue existiendo porque la fase B es el mismo día:

```bash
run_job bootstrap && job_logs       # quita a federala_app los privilegios sobre _prisma_migrations
run_job verify-post && job_logs     # todos los controles en PASS
```

Si la fase B es otro día, primero se hace la [limpieza](#8-limpieza) al cerrar la fase A. Para reabrirla: sesión del paso 0, funciones `gen_secret`, `add_version` y `set_postgres_password`, una `ADMIN_PW` nueva, y otra vez los pasos 2, 4 y 5. Después, los dos `run_job` de arriba. Las contraseñas de `federala_app` y `federala_migrate` no se regeneran.

### 8. Limpieza

```bash
gcloud run jobs delete federala-prod-pg-bootstrap --project="$P" --region="$R" --quiet
set_postgres_password "$(gen_secret)"     # nueva contraseña de postgres que nadie conserva
gcloud secrets delete pg-bootstrap-admin --project="$P" --quiet
unset ADMIN_PW APP_PW MIGRATE_PW JWT_SECRET APP_URL MIGRATE_URL CA_B64
rm -rf "$WORK" pg-bundle.tar.gz
exit                                      # cerrar la sesión de Cloud Shell
```

- **Contraseña de `postgres`:** queda con un valor que nadie conoce. El acceso posterior está en la [recuperación](#9-recuperación-futura-del-acceso-administrativo). Requiere `cloudsql.users.update`, y queda registrado en la auditoría de Cloud SQL.
- **Lo que queda después de la limpieza:**
  - la cuenta `federala-prod-pg-bootstrap`, sin roles;
  - los tres secretos definitivos;
  - los logs de las ejecuciones, sin valores sensibles.

### 9. Recuperación futura del acceso administrativo

Solo cuando haga falta volver a entrar como `postgres`. No regenera `federala_app`, `federala_migrate` ni `jwt-secret`. Requiere `cloudsql.users.update`.

En Cloud Shell, repetir la sesión del paso 0 y las funciones `gen_secret`, `add_version` y `set_postgres_password`. Después:

```bash
ADMIN_PW=$(gen_secret)
gcloud secrets create pg-bootstrap-admin --project="$P" \
  --replication-policy=user-managed --locations="$R" \
  --labels=environment=production,component=pg-bootstrap,lifecycle=temporary
add_version pg-bootstrap-admin "$ADMIN_PW"
set_postgres_password "$ADMIN_PW"
gcloud secrets add-iam-policy-binding pg-bootstrap-admin --project="$P" \
  --member="serviceAccount:$BOOT_SA" --role=roles/secretmanager.secretAccessor --condition=None
```

Recrear el paquete y el Job con los pasos 4 y 5. Ejecutar solo el modo necesario (`verify-pre`, `verify-post` u otro). Al terminar, repetir la [limpieza](#8-limpieza) completa.

## Alternativa en PowerShell para generar y cargar valores

En Windows PowerShell 5.1, enviar un valor por tubería a un ejecutable lo modifica:

- agrega CRLF al final;
- lo recodifica con `$OutputEncoding`, que en 5.1 es ASCII por defecto.

`>` y `Out-File` generan UTF-16LE o agregan BOM. Por eso, en PowerShell **no** se usa `--data-file=-`: los valores se cargan por la API de Secret Manager dentro del mismo proceso, con los bytes exactos en base64. El Job y la fase de ejecución se hacen igual desde Cloud Shell.

```powershell
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Project = 'cclf-produccion'

function New-UrlSafeSecret {
  $bytes = New-Object byte[] 48
  $rng = [Security.Cryptography.RandomNumberGenerator]::Create()
  try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
  [Convert]::ToBase64String($bytes).TrimEnd('=').Replace('+', '-').Replace('/', '_')
}

# Agrega una versión con el contenido exacto (UTF-8 sin BOM, sin salto de línea).
# Devuelve solo el nombre de la versión.
function Add-SecretVersion([string]$Secret, [string]$Value) {
  $data = [Convert]::ToBase64String([Text.UTF8Encoding]::new($false).GetBytes($Value))
  $body = @{ payload = @{ data = $data } } | ConvertTo-Json -Compress
  $token = gcloud auth print-access-token
  $uri = "https://secretmanager.googleapis.com/v1/projects/$Project/secrets/${Secret}:addVersion"
  (Invoke-RestMethod -Method Post -Uri $uri -Headers @{ Authorization = "Bearer $token" } `
     -ContentType 'application/json' -Body $body).name
}

$AppPw = New-UrlSafeSecret; $MigratePw = New-UrlSafeSecret; $JwtSecret = New-UrlSafeSecret
Add-SecretVersion 'database-url-app' "postgresql://federala_app:$AppPw@10.60.0.3:5432/federala_production?schema=public&sslmode=require&connection_limit=5"
Add-SecretVersion 'database-url-migrate' "postgresql://federala_migrate:$MigratePw@10.60.0.3:5432/federala_production?schema=public&sslmode=require"
Add-SecretVersion 'jwt-secret' $JwtSecret
Remove-Variable AppPw, MigratePw, JwtSecret, token -ErrorAction SilentlyContinue
```

- **Historial:** PSReadLine guarda las líneas de comando, que solo contienen nombres de variables, nunca valores. No usar `Start-Transcript` en esta sesión.
- **Contraseña de `postgres`:** el mismo patrón sirve con `Invoke-RestMethod -Method Put` sobre `https://sqladmin.googleapis.com/v1/projects/$Project/instances/federala-prod-db/users?name=postgres`.
- **No probado:** antes de usarlo con valores reales, conviene probar `Add-SecretVersion` contra un secreto de prueba con un valor no sensible y comparar la longitud y el SHA-256 de lo leído.

## TLS e identidad del servidor

| Conexión | Modo | Qué garantiza |
|---|---|---|
| Job (`psql`) → Cloud SQL | `verify-ca` con la CA de la instancia | Cifrado, y el servidor presenta un certificado de esa CA |
| Backend y Jobs (Prisma) → Cloud SQL | `sslmode=require` | Cifrado. **No verifica la identidad del servidor** |
| Instancia | `ssl_mode = ENCRYPTED_ONLY` | Rechaza conexiones sin TLS |

Prisma puede recibir la CA (`sslcert`), pero los certificados de la CA interna de Cloud SQL identifican a la instancia, no a la IP privada. La verificación estricta de host fallaría con `10.60.0.3`. Opciones para evaluar más adelante:

- cambiar `server_ca_mode` a la CA basada en CAS, con nombres DNS en el certificado, y conectar por nombre;
- usar el conector de Cloud SQL.

Mientras tanto, el tráfico va cifrado dentro de una VPC sin IP pública, y la suplantación del servidor requeriría controlar la red privada del proyecto.

## Validaciones posibles

| Momento | Cómo | Qué demuestra |
|---|---|---|
| Antes de producción | Ensayo local completo | Scripts, reejecución, `\password` sin terminal, Prisma con los roles reales |
| Fase A | `verify-pre` | Roles, atributos, membresías, privilegios, privilegios por defecto, TLS, `password_encryption`, `max_connections`, y pruebas funcionales revertidas |
| Fase A | `check-logins` | Las contraseñas de los secretos coinciden con las de la base y la sesión usa TLS |
| Fase B | `verify-post` | Todo lo anterior, más migraciones completas, propiedad de los objetos, CRUD de la app sobre cada tabla y aislamiento de `_prisma_migrations` |
| Cualquier momento | `bootstrap` otra vez | Convergencia sin cambios de contraseñas ni propietarios |

## Riesgos y decisiones pendientes

| Tema | Estado |
|---|---|
| `CREATE` sobre la base para `federala_migrate` | No otorgado. La primera ejecución local aplicó las migraciones sin ese privilegio |
| `\password` sin terminal | La primera ejecución configuró las contraseñas y comprobó las dos conexiones. La segunda ejecución no volvió a confirmar el conjunto |
| Membresía temporal | Los scripts usan `GRANT … WITH INHERIT FALSE, SET TRUE` y `REVOKE` dentro de una transacción (PostgreSQL 16+). Lo valida el ensayo, y `verify-pre` detecta membresías residuales |
| Dueño de la base creada por la API | Supuesto: `cloudsqlsuperuser`. `bootstrap.sql` aborta si quien ejecuta no tiene sus privilegios |
| Límites de conexiones (30 y 3) | Propuestos. `verify-pre` informa `max_connections`: si es menor de lo previsto, se ajustan antes del backend |
| Imagen de `psql` | Docker Hub fijada por digest, o copia a Artifact Registry: **decisión pendiente**. Falta confirmar que Cloud Run acepta la imagen de Docker Hub sin restricciones de la organización |
| Tamaño de `PG_BUNDLE_B64` | Resuelto para el paquete de los cuatro scripts: unos 12,7 KB en base64, por debajo del máximo de 32 KB por variable. No empaquetar el directorio entero |
| `gcloud run jobs execute --update-env-vars` | Sintaxis a confirmar con `--help` antes de la ejecución |
| Auditoría de la API de Cloud SQL | El cambio de contraseña de `postgres` pasa por la API. No se verificó si el registro de auditoría guarda el cuerpo de la solicitud. Por eso la contraseña se reemplaza al terminar |
| Identidad del servidor en Prisma | `sslmode=require` sin verificación (ver [TLS](#tls-e-identidad-del-servidor)). **Decisión pendiente** |
| Contenedor como root | La imagen oficial corre `bash` como root. Solo ejecuta `psql` cliente, sin escuchar en ningún puerto |
| `statement_timeout` o `idle_in_transaction_session_timeout` por rol | No configurados. Evaluarlos con el backend en T8 |
