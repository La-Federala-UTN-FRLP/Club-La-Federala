#!/usr/bin/env bash
# shellcheck source-path=SCRIPTDIR
# Smoke test del backend: smoke-backend.sh <url-base>
# La autenticación IAM de Cloud Run va en X-Serverless-Authorization (ID token del deployer, nunca se
# imprime). No inicia sesión ni usa credenciales de la aplicación:
#   - /health → 200 {"status":"ok"} con X-Request-Id (UUID) y Cache-Control no-store;
#   - ruta protegida sin sesión → 401 {code: UNAUTHORIZED} sin caché;
#   - escritura sin la cabecera CSRF → 403 CSRF_REJECTED; con ella y el origen del frontend → aceptada.
#     Lo segundo confirma que FRONTEND_URL del servicio es el sitio publicado;
#   - ruta protegida con una sesión inexistente de formato válido → 401 UNAUTHORIZED. Esa sesión se
#     busca en PostgreSQL: un 500 o cualquier otro resultado indica que la base no responde (#416).
# No prueba un login real ni escribe en la base.
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
require_env ID_TOKEN HOSTING_URL
base=${1:?url base}
[[ "$base" =~ ^https://[a-z0-9-]+(---[a-z0-9-]+)?\.[a-z0-9.-]+\.run\.app$ ]] || fail "URL de backend inesperada: $base"
uuid='^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
iam=(-H "X-Serverless-Authorization: Bearer $ID_TOKEN")

health_ok() { api_call "$base/health" "${iam[@]}"; [ "$(api_status)" = 200 ]; }
retry 6 5 health_ok || fail "/health respondió $(api_status) en $base"
jq -e '.status == "ok"' "$tmp/body" >/dev/null || fail "/health devolvió un cuerpo inesperado"
[[ "$(api_header x-request-id)" =~ $uuid ]] || fail "/health sin X-Request-Id válido"
[ "$(api_header cache-control)" = no-store ] || fail "/health sin Cache-Control: no-store"
log "/health OK (X-Request-Id $(api_header x-request-id))"

check_session_contract "$base" "$HOSTING_URL" "${iam[@]}"
log "contrato de sesión: 401 sin sesión, 403 sin cabecera CSRF, logout aceptado desde $HOSTING_URL"
check_database_reachable "$base" "${iam[@]}"
log "PostgreSQL: una sesión inexistente se consultó y se rechazó con 401"
summary "- Smoke \`$base\`: /health 200 con X-Request-Id; /api/lotes sin sesión 401; CSRF activo y origen \`$HOSTING_URL\` autorizado; PostgreSQL consultado (sesión inexistente → 401)"
