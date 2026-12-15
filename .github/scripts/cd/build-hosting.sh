#!/usr/bin/env bash
# shellcheck source-path=SCRIPTDIR
# Build de Firebase Hosting sin credenciales cloud, con el procedimiento del job build-web de staging:
# npm ci, build:hosting con la API indicada y mocks desactivados, controles del bundle y SHA256SUMS.
# Deja dist/ y SHA256SUMS en OUT_DIR, que es lo que verifica y publica deploy-hosting.sh.
# Uso, desde la raíz del repositorio: API_BASE_URL=https://<host>/api OUT_DIR=<dir> build-hosting.sh
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
require_env API_BASE_URL OUT_DIR
[[ "$API_BASE_URL" =~ ^https://[A-Za-z0-9.-]+/api$ ]] || fail "API_BASE_URL debe ser https://<host>/api"

cd frontend
npm ci
# El guard de config/hosting.js valida la URL y los flags antes de compilar.
VITE_API_BASE_URL=$API_BASE_URL VITE_REPORTES_MOCK=false VITE_AUTH_USE_MOCK=false VITE_RBAC_DISABLE_UI=false \
  npm run build:hosting

grep -rqF "$API_BASE_URL" dist/assets || fail "el bundle no contiene la API configurada"
! grep -rqE 'api\.example\.invalid|localhost:3000' dist || fail "el bundle contiene una API de prueba o local"
[ -f dist/index.html ] || fail "falta dist/index.html"
find dist -type f -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS
mkdir -p "$OUT_DIR"
cp -R dist SHA256SUMS "$OUT_DIR/"
log "build de Hosting: $(wc -l < SHA256SUMS) archivos, API $API_BASE_URL"
