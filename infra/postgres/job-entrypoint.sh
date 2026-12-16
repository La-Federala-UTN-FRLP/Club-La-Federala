#!/usr/bin/env bash
# Punto de entrada del Cloud Run Job temporal de inicialización de PostgreSQL de producción.
# Procedimiento completo: infra/postgres/README.md.
#
# Uso: job-entrypoint.sh <modo>
#   bootstrap      aplica bootstrap.sql como usuario administrativo.
#   verify-pre     controles anteriores a Prisma (verify-pre-prisma.sql).
#   verify-post    controles posteriores a Prisma (verify-post-prisma.sql).
#   set-passwords  fija las contraseñas de federala_app y federala_migrate con las de los
#                  secretos database-url-app y database-url-migrate. Requiere
#                  PG_ALLOW_SET_PASSWORDS=yes. La contraseña viaja ya cifrada (SCRAM, \password).
#   check-logins   inicia sesión como federala_app y federala_migrate con las URLs de los
#                  secretos y comprueba que la sesión usa TLS.
#
# Variables (las de conexión las usa psql directamente):
#   PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD   conexión administrativa (PGPASSWORD desde Secret Manager).
#   PG_SERVER_CA_B64                             certificado de la CA del servidor, en base64 (no es secreto).
#   DATABASE_URL_APP DATABASE_URL_MIGRATE        solo set-passwords y check-logins, desde Secret Manager.
#   PG_MIGRATE_CAN_CREATE_SCHEMA=yes             opcional, ver bootstrap.sql.
#   PG_LOCAL_REHEARSAL=yes                       solo ensayo local con Docker: conexión sin TLS.
#
# Nunca imprime contraseñas, URLs ni el valor de PGPASSWORD. No usar `bash -x`.
set -euo pipefail
umask 077

dir=$(cd "$(dirname "$0")" && pwd)
mode=${1:-}

log() { printf '[pg-bootstrap] %s\n' "$*"; }
fail() { printf '[pg-bootstrap] ERROR: %s\n' "$*" >&2; exit 1; }

require_env() {
  local name
  for name in "$@"; do
    [ -n "${!name:-}" ] || fail "falta la variable $name"
  done
}

require_env PGHOST PGPORT PGDATABASE PGUSER PGPASSWORD
[ "$PGDATABASE" = federala_production ] || fail "PGDATABASE debe ser federala_production"

psql_vars=()
if [ "${PG_MIGRATE_CAN_CREATE_SCHEMA:-}" = yes ]; then
  psql_vars+=(--set=migrate_can_create_schema=1)
fi

# TLS con verificación de la CA del servidor. Cloud SQL emite el certificado para el nombre de la
# instancia, no para la IP privada: verify-ca valida la cadena sin comparar el host.
if [ "${PG_LOCAL_REHEARSAL:-}" = yes ]; then
  [ "$PGHOST" != 10.60.0.3 ] || fail "PG_LOCAL_REHEARSAL no se puede usar contra producción"
  log "ADVERTENCIA: ensayo local sin TLS"
  export PGSSLMODE=disable
  psql_vars+=(--set=ensayo_local=1)
else
  require_env PG_SERVER_CA_B64
  printf '%s' "$PG_SERVER_CA_B64" | base64 -d > "$dir/server-ca.pem"
  grep -q -- '-----BEGIN CERTIFICATE-----' "$dir/server-ca.pem" || fail "PG_SERVER_CA_B64 no contiene un certificado PEM"
  export PGSSLMODE=verify-ca
  export PGSSLROOTCERT="$dir/server-ca.pem"
fi
export PGCONNECT_TIMEOUT=10
export PGAPPNAME="federala-pg-bootstrap-$mode"

psql_admin() { psql --no-psqlrc --set=ON_ERROR_STOP=1 "${psql_vars[@]}" "$@"; }

run_sql() {
  log "ejecutando $1 (sha256 $(sha256sum "$dir/$1" | cut -d' ' -f1))"
  psql_admin --file="$dir/$1"
}

# Separa una URL de Prisma con el formato que genera el procedimiento de credenciales:
#   postgresql://USUARIO:CONTRASEÑA@HOST:PUERTO/BASE?PARAMETROS
# Deja el resultado en url_user, url_password, url_host, url_port, url_db y url_query, y valida
# que apunte a esta instancia y base, con TLS obligatorio. Los mensajes nunca incluyen la URL.
parse_url() {
  local name=$1 expected_user=$2 url rest userinfo hostpart
  url=${!name:-}
  [ -n "$url" ] || fail "falta la variable $name"
  [[ "$url" == postgresql://* ]] || fail "$name no empieza con postgresql://"
  rest=${url#postgresql://}
  userinfo=${rest%%@*}
  hostpart=${rest#*@}
  url_user=${userinfo%%:*}
  url_password=${userinfo#*:}
  url_host=${hostpart%%:*}
  rest=${hostpart#*:}
  url_port=${rest%%/*}
  rest=${rest#*/}
  url_db=${rest%%\?*}
  url_query=${rest#"$url_db"}

  [ "$url_user" = "$expected_user" ] || fail "$name no corresponde al rol $expected_user"
  [[ "$url_password" =~ ^[A-Za-z0-9_-]{43,128}$ ]] || fail "la contraseña de $name no tiene el formato esperado"
  [ "$url_host" = "$PGHOST" ] || fail "$name apunta a otro host"
  [ "$url_port" = "$PGPORT" ] || fail "$name apunta a otro puerto"
  [ "$url_db" = "$PGDATABASE" ] || fail "$name apunta a otra base"
  [[ "$url_query" == *sslmode=require* ]] || fail "$name no exige TLS (sslmode=require)"
}

# \password calcula el verificador SCRAM en el cliente: PostgreSQL nunca recibe la contraseña en
# texto plano, y por eso no puede aparecer en sus logs. Sin terminal, psql lee la contraseña
# (dos veces) de la entrada estándar.
set_password() {
  local role=$1 name=$2
  parse_url "$name" "$role"
  printf '%s\n%s\n' "$url_password" "$url_password" \
    | psql_admin --quiet --command="\\password $role" > /dev/null
  log "contraseña de $role actualizada"
}

check_login() {
  local role=$1 name=$2 result
  parse_url "$name" "$role"
  result=$(PGUSER=$role PGPASSWORD=$url_password psql --no-psqlrc --set=ON_ERROR_STOP=1 --tuples-only --no-align \
    --command="SELECT current_user || '|' || coalesce((SELECT ssl::text FROM pg_stat_ssl WHERE pid = pg_backend_pid()), 'false')")
  case "$result" in
    "$role|true") log "PASS $role inicia sesión con TLS" ;;
    "$role|false")
      [ "${PG_LOCAL_REHEARSAL:-}" = yes ] || fail "$role inició sesión sin TLS"
      log "PASS $role inicia sesión (ensayo local sin TLS)" ;;
    *) fail "resultado inesperado al iniciar sesión como $role" ;;
  esac
}

log "modo: ${mode:-ninguno}, base: $PGDATABASE, usuario administrativo: $PGUSER"
case "$mode" in
  bootstrap)   run_sql bootstrap.sql ;;
  verify-pre)  run_sql verify-pre-prisma.sql ;;
  verify-post) run_sql verify-post-prisma.sql ;;
  set-passwords)
    [ "${PG_ALLOW_SET_PASSWORDS:-}" = yes ] || fail "set-passwords requiere PG_ALLOW_SET_PASSWORDS=yes"
    set_password federala_app DATABASE_URL_APP
    set_password federala_migrate DATABASE_URL_MIGRATE
    ;;
  check-logins)
    check_login federala_app DATABASE_URL_APP
    check_login federala_migrate DATABASE_URL_MIGRATE
    ;;
  *) fail "modo desconocido: usar bootstrap, verify-pre, verify-post, set-passwords o check-logins" ;;
esac
log "modo $mode: completado"
