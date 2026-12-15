#!/usr/bin/env bash
# shellcheck source-path=SCRIPTDIR
# Verifica el sitio publicado contra el build: verify-hosting.sh <url-https> <dist>
# - index.html servido = index.html del build (sha256), por HTTPS y con 200;
# - el asset JS principal responde 200 y es el del build;
# - una ruta de la SPA (/reportes) devuelve el mismo index (rewrite);
# - /api llega a Cloud Run en el mismo origen, con Origin y la cabecera CSRF intactos y sin caché.
# No prueba un login real ni el paso de la cookie: eso se comprueba a mano después del despliegue.
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
url=${1:?url}
dist=${2:?dist}
[[ "$url" =~ ^https:// ]] || fail "Hosting debe verificarse por HTTPS"
sha() { sha256sum "$1" | cut -d' ' -f1; }
asset=$(grep -oE '/assets/index-[A-Za-z0-9_-]+\.js' "$dist/index.html" | head -1)
[ -n "$asset" ] || fail "no se encontró el asset principal en index.html"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

served_matches() { # ruta, archivo del build
  local code
  code=$(curl -sS --max-time 20 -o "$tmp/page" -w '%{http_code}' "$url$1" || echo 000)
  [ "$code" = 200 ] && [ "$(sha "$tmp/page")" = "$(sha "$dist$2")" ]
}
retry 10 6 served_matches / /index.html || fail "$url/ no sirve el index.html del build"
served_matches /reportes /index.html || fail "la ruta /reportes no devuelve el index (rewrite SPA)"
served_matches "$asset" "$asset" || fail "$asset no es el asset del build"
check_session_contract "$url" "$url"
summary "- Sitio \`$url\`: index y \`$asset\` del build, rewrite SPA en /reportes, /api en el mismo origen (401 sin sesión, CSRF activo, sin caché)"
log "Hosting verificado"
