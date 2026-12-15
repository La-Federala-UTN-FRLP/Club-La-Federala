#!/usr/bin/env bash
# shellcheck source-path=SCRIPTDIR
# Publica en Firebase Hosting (sitio existente, solo Hosting) el build que generó y verificó el job
# build-web, y comprueba el sitio publicado. Autenticación: ADC federadas (WIF), sin FIREBASE_TOKEN.
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
require_env PROJECT_ID HOSTING_SITE HOSTING_URL SERVICE REGION DIST_DIR PREV_HOSTING_VERSION FIREBASE_TOOLS_VERSION COMMIT_SHA RUN_ID
[ -f firebase.json ] || fail "ejecutar desde la raíz del repositorio (falta firebase.json)"
[ "$(jq -r '.hosting.site' firebase.json)" = "$HOSTING_SITE" ] || fail "firebase.json no apunta al sitio $HOSTING_SITE"
[ "$(jq -r '.hosting.public' firebase.json)" = frontend/dist ] || fail "firebase.json no publica frontend/dist"
# Gana el primer rewrite que coincide: el de /api tiene que estar antes que el de la SPA.
jq -e --arg s "$SERVICE" --arg r "$REGION" '.hosting.rewrites[0] | .source == "/api{,/**}" and .run.serviceId == $s and .run.region == $r' firebase.json >/dev/null \
  || fail "el primer rewrite de firebase.json no envía /api a $SERVICE ($REGION)"

(cd "$DIST_DIR" && sha256sum --strict -c --quiet SHA256SUMS) || fail "el build no coincide con su SHA256SUMS"
! grep -rqE 'run\.app|localhost:3000' "$DIST_DIR/dist" || fail "el bundle contiene la URL de un backend"
rm -rf frontend/dist
cp -R "$DIST_DIR/dist" frontend/dist

npx --yes "firebase-tools@$FIREBASE_TOOLS_VERSION" deploy --only hosting --project "$PROJECT_ID" \
  --non-interactive --message "CD ${COMMIT_SHA:0:12} run $RUN_ID" \
  || fail "firebase deploy falló; Hosting debería seguir sirviendo ${PREV_HOSTING_VERSION##*/} (verificar en la consola)"

token=$(gcloud auth print-access-token)
new_version=$(curl -fsS -H "Authorization: Bearer $token" -H "x-goog-user-project: $PROJECT_ID" \
  "https://firebasehosting.googleapis.com/v1beta1/sites/$HOSTING_SITE/channels/live/releases?pageSize=1" \
  | jq -r '.releases[0].version.name // ""')
unset token
[ -n "$new_version" ] && [ "$new_version" != "$PREV_HOSTING_VERSION" ] || fail "Hosting no publicó una versión nueva ($new_version)"
output hosting-version "$new_version"
summary "### Hosting"
summary "- Versión publicada \`${new_version##*/}\` (antes \`${PREV_HOSTING_VERSION##*/}\`)"

bash "$(dirname "$0")/verify-hosting.sh" "$HOSTING_URL" frontend/dist
