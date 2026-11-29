#!/usr/bin/env bash
# shellcheck source-path=SCRIPTDIR
# Smoke test del backend: smoke-backend.sh <url-base>
# La autenticación IAM de Cloud Run va en X-Serverless-Authorization (ID token del deployer, nunca se
# imprime), así Authorization queda libre para el JWT de negocio, que este test NO envía:
#   - /health → 200 {"status":"ok"} con X-Request-Id (UUID) y Cache-Control no-store;
#   - ruta protegida sin JWT de negocio → 401 {code: UNAUTHORIZED} con X-Request-Id.
# /health no prueba la conexión a PostgreSQL.
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
require_env ID_TOKEN
base=${1:?url base}
[[ "$base" =~ ^https://[a-z0-9-]+(---[a-z0-9-]+)?\.[a-z0-9.-]+\.run\.app$ ]] || fail "URL de backend inesperada: $base"
uuid='^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

call() { # ruta → escribe $tmp/status, $tmp/headers, $tmp/body
  curl -sS --max-time 20 -o "$tmp/body" -D "$tmp/headers" -w '%{http_code}' \
    -H "X-Serverless-Authorization: Bearer $ID_TOKEN" "$base$1" > "$tmp/status" || echo 000 > "$tmp/status"
}
header() { tr -d '\r' < "$tmp/headers" | sed -n "s/^$1: *//Ip" | tail -1; }

health_ok() { call /health; [ "$(cat "$tmp/status")" = 200 ]; }
retry 6 5 health_ok || fail "/health respondió $(cat "$tmp/status") en $base"
jq -e '.status == "ok"' "$tmp/body" >/dev/null || fail "/health devolvió un cuerpo inesperado"
[[ "$(header x-request-id)" =~ $uuid ]] || fail "/health sin X-Request-Id válido"
[ "$(header cache-control)" = no-store ] || fail "/health sin Cache-Control: no-store"
log "/health OK (X-Request-Id $(header x-request-id))"

call /api/lotes
[ "$(cat "$tmp/status")" = 401 ] || fail "ruta protegida sin JWT de negocio respondió $(cat "$tmp/status") (se esperaba 401)"
jq -e '.success == false and .code == "UNAUTHORIZED"' "$tmp/body" >/dev/null || fail "401 sin el contrato de error esperado"
[[ "$(header x-request-id)" =~ $uuid ]] || fail "401 sin X-Request-Id válido"
log "ruta protegida sin JWT de negocio: 401 UNAUTHORIZED"
summary "- Smoke \`$base\`: /health 200 con X-Request-Id; /api/lotes sin JWT de negocio 401 UNAUTHORIZED"
