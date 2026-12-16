#!/usr/bin/env bash
# Ensayo local completo de infra/postgres con Docker, sin acceso a Google Cloud.
#
# Levanta PostgreSQL 17 descartable que reproduce las restricciones de Cloud SQL (el administrador
# no es superusuario y la base pertenece a cloudsqlsuperuser) y ejecuta en orden:
# bootstrap (dos veces), verify-pre, set-passwords, check-logins, migraciones reales de Prisma
# con federala_migrate, bootstrap, verify-post, bootstrap otra vez y un control de membresías.
#
# Solo crea recursos con el prefijo fed-pg-ensayo-<marca> y los borra al terminar, también si
# falla. La imagen de PostgreSQL se borra solo si la descargó este ensayo. Credenciales
# aleatorias de un solo uso, nunca impresas. Datos: ninguno (solo el esquema de las migraciones).
#
# Uso: bash infra/postgres/ensayo-local.sh
set -euo pipefail

here=$(cd "$(dirname "$0")" && pwd)
repo=$(cd "$here/../.." && pwd)
# Rutas para docker: en Git Bash, formato Windows (C:/...) y sin conversión automática.
host_dir=$(cd "$here" && { pwd -W 2>/dev/null || pwd; })
backend_dir=$(cd "$repo/Backend" && { pwd -W 2>/dev/null || pwd; })
export MSYS_NO_PATHCONV=1

PG_IMAGE=${PG_IMAGE:-postgres:17-bookworm}
id="fed-pg-ensayo-$(date +%s)"
net=$id
db="$id-db"
migrate_image="$id-migrate:local"
pulled_pg_image=no
built_migrate_image=no

step() { printf '\n== %s\n' "$*"; }

cleanup() {
  local status=$?
  docker rm -f "$db" > /dev/null 2>&1 || true
  docker network rm "$net" > /dev/null 2>&1 || true
  if [ "$built_migrate_image" = yes ]; then docker rmi "$migrate_image" > /dev/null 2>&1 || true; fi
  if [ "$pulled_pg_image" = yes ]; then docker rmi "$PG_IMAGE" > /dev/null 2>&1 || true; fi
  unset POSTGRES_PASSWORD PGPASSWORD ADMIN_PW DATABASE_URL_APP DATABASE_URL_MIGRATE DATABASE_URL DIRECT_URL
  if [ "$status" -eq 0 ]; then
    step "ENSAYO APROBADO. Recursos del ensayo eliminados."
  else
    step "ENSAYO FALLIDO (código $status). Recursos del ensayo eliminados."
  fi
}
trap cleanup EXIT

# 48 bytes aleatorios en base64url: 64 caracteres A-Z a-z 0-9 - _.
gen_secret() { head -c 48 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n'; }

# Ejecuta job-entrypoint.sh igual que el Job de Cloud Run, sin terminal (-i sin -t).
run_mode() {
  local mode=$1
  shift
  step "modo $mode"
  docker run --rm -i --network "$net" -v "$host_dir:/pg:ro" \
    -e PGHOST="$db" -e PGPORT=5432 -e PGDATABASE=federala_production -e PGUSER=admin_ensayo \
    -e PGPASSWORD -e PG_LOCAL_REHEARSAL=yes "$@" \
    --entrypoint bash "$PG_IMAGE" /pg/job-entrypoint.sh "$mode" < /dev/null
}

# Consulta de solo lectura como superusuario local, para controles que el ensayo agrega.
psql_super() { docker exec -i "$db" psql -U postgres -d federala_production -v ON_ERROR_STOP=1 -X -q "$@"; }

step "preparación ($id)"
if ! docker image inspect "$PG_IMAGE" > /dev/null 2>&1; then
  docker pull -q "$PG_IMAGE" > /dev/null
  pulled_pg_image=yes
fi
docker network create "$net" > /dev/null

POSTGRES_PASSWORD=$(gen_secret)
PGPASSWORD=$(gen_secret)
export POSTGRES_PASSWORD PGPASSWORD
docker run -d --name "$db" --network "$net" -e POSTGRES_PASSWORD "$PG_IMAGE" > /dev/null

# Durante la inicialización el servidor temporal no escucha por TCP: listo por TCP = listo de verdad.
for _ in $(seq 1 60); do
  docker exec "$db" pg_isready -q -h 127.0.0.1 -U postgres && break
  sleep 1
done
docker exec "$db" pg_isready -q -h 127.0.0.1 -U postgres

step "simulación de Cloud SQL: admin_ensayo con CREATEROLE, miembro de cloudsqlsuperuser, sin SUPERUSER"
export ADMIN_PW=$PGPASSWORD
docker exec -i -e ADMIN_PW "$db" psql -U postgres -v ON_ERROR_STOP=1 -X -q <<'SQL'
\getenv admin_pw ADMIN_PW
CREATE ROLE cloudsqlsuperuser NOLOGIN CREATEROLE CREATEDB;
CREATE ROLE admin_ensayo LOGIN CREATEROLE IN ROLE cloudsqlsuperuser PASSWORD :'admin_pw';
CREATE DATABASE federala_production OWNER cloudsqlsuperuser;
SQL

app_pw=$(gen_secret)
migrate_pw=$(gen_secret)
export DATABASE_URL_APP="postgresql://federala_app:${app_pw}@${db}:5432/federala_production?schema=public&sslmode=require&connection_limit=5"
export DATABASE_URL_MIGRATE="postgresql://federala_migrate:${migrate_pw}@${db}:5432/federala_production?schema=public&sslmode=require"

run_mode bootstrap
run_mode bootstrap
run_mode verify-pre
run_mode set-passwords -e PG_ALLOW_SET_PASSWORDS=yes -e DATABASE_URL_APP -e DATABASE_URL_MIGRATE
run_mode check-logins -e DATABASE_URL_APP -e DATABASE_URL_MIGRATE

step "migraciones de Prisma con la imagen migrate y el rol federala_migrate"
docker build -q --target migrate -t "$migrate_image" "$backend_dir" > /dev/null
built_migrate_image=yes
# Igual que en producción, DATABASE_URL y DIRECT_URL salen de la misma URL (aquí sin TLS).
export DATABASE_URL="postgresql://federala_migrate:${migrate_pw}@${db}:5432/federala_production?schema=public&sslmode=disable"
export DIRECT_URL=$DATABASE_URL
docker run --rm --network "$net" -e DATABASE_URL -e DIRECT_URL -e CHECKPOINT_DISABLE=1 "$migrate_image"
unset DATABASE_URL DIRECT_URL

run_mode bootstrap
run_mode verify-post
run_mode check-logins -e DATABASE_URL_APP -e DATABASE_URL_MIGRATE
run_mode bootstrap

step "membresías del administrador después de todas las ejecuciones"
psql_super <<'SQL'
\pset footer off
SELECT r.rolname AS rol, m.rolname AS miembro, g.rolname AS otorgante,
       am.admin_option AS admin, am.inherit_option AS inherit, am.set_option AS set
FROM pg_auth_members AS am
JOIN pg_roles AS r ON r.oid = am.roleid
JOIN pg_roles AS m ON m.oid = am.member
JOIN pg_roles AS g ON g.oid = am.grantor
WHERE r.rolname IN ('federala_app', 'federala_migrate')
ORDER BY 1, 2, 3;

DO $$
BEGIN
  IF (SELECT count(*) FROM pg_auth_members AS am
      JOIN pg_roles AS r ON r.oid = am.roleid
      WHERE r.rolname IN ('federala_app', 'federala_migrate')
        AND am.member = 'admin_ensayo'::regrole AND am.admin_option) <> 2 THEN
    RAISE EXCEPTION 'admin_ensayo perdió ADMIN OPTION sobre federala_app o federala_migrate';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_auth_members AS am
             JOIN pg_roles AS r ON r.oid = am.roleid
             WHERE r.rolname IN ('federala_app', 'federala_migrate')
               AND (am.set_option OR am.inherit_option)) THEN
    RAISE EXCEPTION 'quedó una membresía con SET o INHERIT sobre federala_app o federala_migrate';
  END IF;
  RAISE NOTICE 'PASS admin_ensayo conserva ADMIN OPTION y no quedan membresías temporales';
END
$$;
SQL
