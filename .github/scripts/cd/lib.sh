#!/usr/bin/env bash
# Funciones comunes de los scripts del CD de staging. Documentación: docs/cloud/g5/despliegue-continuo.md
# Uso: source "$(dirname "$0")/lib.sh"
set -euo pipefail

log() { printf '%s\n' "$*"; }
# A stderr: dentro de una sustitución de comando ($(...)) el motivo no debe quedar capturado y perderse.
fail() { printf '::error::%s\n' "$*" >&2; exit 1; }

# Falla si falta alguna variable requerida (o está vacía).
require_env() {
  local name
  for name in "$@"; do
    [ -n "${!name:-}" ] || fail "falta la variable $name"
  done
}

# Agrega una línea al resumen de la ejecución (o a stdout fuera de Actions).
summary() { printf '%s\n' "$*" >> "${GITHUB_STEP_SUMMARY:-/dev/stdout}"; }

# Publica una salida del step: output nombre valor.
output() { printf '%s=%s\n' "$1" "$2" >> "${GITHUB_OUTPUT:-/dev/null}"; }

# Referencia de imagen por digest válida del registro del proyecto: <AR_REPO>/<nombre>@sha256:<64 hex>.
is_digest_ref() {
  [[ "$1" =~ ^${AR_REPO//./\\.}/(api|migrate)@sha256:[0-9a-f]{64}$ ]]
}

# Request de prueba a la API: api_call <url> [opciones de curl]. Deja $tmp/status, $tmp/headers y $tmp/body.
api_call() {
  curl -sS --max-time 20 -o "$tmp/body" -D "$tmp/headers" -w '%{http_code}' "${@:2}" "$1" > "$tmp/status" || echo 000 > "$tmp/status"
}
api_status() { cat "$tmp/status"; }
api_header() { tr -d '\r' < "$tmp/headers" | sed -n "s/^$1: *//Ip" | tail -1; }
api_code() { jq -e --arg c "$1" '.success == false and .code == $c' "$tmp/body" >/dev/null 2>&1; }

# Contrato de sesión sin credenciales: check_session_contract <url-base> <origin del frontend> [opciones de curl].
# No inicia sesión ni consulta la base: un logout sin cookie responde 204.
check_session_contract() {
  local base=$1 origin=$2; shift 2
  api_call "$base/api/lotes" "$@"
  [ "$(api_status)" = 401 ] || fail "$base/api/lotes sin sesión respondió $(api_status) (se esperaba 401)"
  api_code UNAUTHORIZED || fail "401 sin el contrato de error esperado"
  [[ "$(api_header cache-control)" == *no-store* ]] || fail "respuesta de /api sin Cache-Control: no-store"
  # Con --data '' curl envía Content-Length: 0; sin él, el balanceador responde 411.
  api_call "$base/api/auth/logout" --data '' -H "Origin: $origin" "$@"
  [ "$(api_status)" = 403 ] && api_code CSRF_REJECTED || fail "escritura sin cabecera CSRF respondió $(api_status) (se esperaba 403 CSRF_REJECTED)"
  api_call "$base/api/auth/logout" --data '' -H "Origin: $origin" -H 'X-CSRF-Protection: 1' "$@"
  [ "$(api_status)" = 204 ] || fail "logout desde $origin respondió $(api_status) (se esperaba 204): revisar FRONTEND_URL del servicio"
}

# Conectividad con PostgreSQL sin credenciales reales: check_database_reachable <url-base> [opciones de curl].
# Una cookie __session con formato válido (32 bytes aleatorios en base64url, 43 caracteres) obliga a
# authenticate a buscarla en la tabla Sesion (sesion.service.ts, validarSesion: findUnique). No existe, así
# que la respuesta esperada es 401 UNAUTHORIZED; si la consulta falla, el error va al handler (500).
# Es una lectura: no crea registros, no inicia sesión y la credencial no se imprime.
check_database_reachable() {
  local base=$1 credencial; shift
  credencial=$(head -c 32 /dev/urandom | base64 | tr '+/' '-_' | tr -d '=\n')
  [[ "$credencial" =~ ^[A-Za-z0-9_-]{43}$ ]] || fail "no se pudo generar la credencial de prueba"
  api_call "$base/api/lotes" -H "Cookie: __session=$credencial" "$@"
  [ "$(api_status)" = 401 ] && api_code UNAUTHORIZED \
    || fail "$base/api/lotes con una sesión inexistente respondió $(api_status) (se esperaba 401 UNAUTHORIZED): PostgreSQL no respondió o la validación de sesión falló"
}

# Espera a que un comando tenga éxito: retry <intentos> <segundos> comando...
# CD_RETRY_WAIT reemplaza la espera (solo para los tests locales).
retry() {
  local tries=$1 wait=${CD_RETRY_WAIT:-$2} i
  shift 2
  for ((i = 1; i <= tries; i++)); do
    if "$@"; then return 0; fi
    [ "$i" -lt "$tries" ] && sleep "$wait"
  done
  return 1
}
