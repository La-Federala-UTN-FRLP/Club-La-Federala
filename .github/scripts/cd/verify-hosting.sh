#!/usr/bin/env bash
# shellcheck source-path=SCRIPTDIR
# Verifica el sitio publicado contra el build: verify-hosting.sh <url-https> <dist> <api-base-url>
# - index.html servido = index.html del build (sha256), por HTTPS y con 200;
# - el asset JS principal responde 200 y contiene la API configurada;
# - una ruta de la SPA (/reportes) devuelve el mismo index (rewrite).
# No prueba el login: el acceso público al backend depende de G4.
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
url=${1:?url}
dist=${2:?dist}
api=${3:?api}
[[ "$url" =~ ^https:// ]] || fail "Hosting debe verificarse por HTTPS"
expected=$(sha256sum "$dist/index.html" | cut -d' ' -f1)
asset=$(grep -oE '/assets/index-[A-Za-z0-9_-]+\.js' "$dist/index.html" | head -1)
[ -n "$asset" ] || fail "no se encontró el asset principal en index.html"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

served_matches() { # ruta
  local code
  code=$(curl -sS --max-time 20 -o "$tmp/page" -w '%{http_code}' "$url$1" || echo 000)
  [ "$code" = 200 ] && [ "$(sha256sum "$tmp/page" | cut -d' ' -f1)" = "$expected" ]
}
retry 10 6 served_matches / || fail "$url/ no sirve el index.html del build"
served_matches /reportes || fail "la ruta /reportes no devuelve el index (rewrite SPA)"
code=$(curl -sS --max-time 20 -o "$tmp/asset" -w '%{http_code}' "$url$asset" || echo 000)
[ "$code" = 200 ] || fail "$asset respondió $code"
grep -qF "$api" "$tmp/asset" || fail "el asset publicado no contiene la API configurada"
summary "- Sitio \`$url\`: index del build (200), \`$asset\` 200 con la API configurada, rewrite SPA en /reportes"
log "Hosting verificado"
