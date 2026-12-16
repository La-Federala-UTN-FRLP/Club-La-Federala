#!/usr/bin/env bash
# shellcheck source-path=SCRIPTDIR
# Build de Firebase Hosting sin credenciales cloud, con el procedimiento del job build-web de staging:
# npm ci, build:hosting con mocks desactivados, controles del bundle y SHA256SUMS.
# La API no se configura: el frontend usa /api en el mismo origen, que Hosting reenvía a Cloud Run.
# Deja dist/ y SHA256SUMS en OUT_DIR, que es lo que verifica y publica deploy-hosting.sh.
# Uso, desde la raíz del repositorio: OUT_DIR=<dir> build-hosting.sh
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
require_env OUT_DIR

cd frontend
npm ci
# El guard de config/hosting.js valida los flags antes de compilar.
VITE_REPORTES_MOCK=false VITE_AUTH_USE_MOCK=false VITE_RBAC_DISABLE_UI=false npm run build:hosting

! grep -rqE 'run\.app|localhost:3000' dist || fail "el bundle contiene la URL de un backend"
[ -f dist/index.html ] || fail "falta dist/index.html"
find dist -type f -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS
mkdir -p "$OUT_DIR"
cp -R dist SHA256SUMS "$OUT_DIR/"
log "build de Hosting: $(wc -l < SHA256SUMS) archivos"
