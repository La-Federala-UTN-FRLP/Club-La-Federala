#!/usr/bin/env bash
# shellcheck source-path=SCRIPTDIR
# Producción, antes de desplegar la API: comprueba que la imagen api y la imagen vigente del Job de
# migraciones salieron del mismo commit (tags <sha> o <sha>-<run_id> de publish-images.sh) y que la
# última ejecución del Job usó esa imagen y terminó bien. Solo lee: no ejecuta ni modifica nada.
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
require_env REGION AR_REPO MIGRATE_JOB API_IMAGE
[[ "$API_IMAGE" == "$AR_REPO/api@"* ]] && is_digest_ref "$API_IMAGE" || fail "API_IMAGE debe ser api por digest del registro"

# Commit de una imagen por digest, según sus tags en Artifact Registry. Exige uno solo.
# Cada elemento de `docker tags list --format=json` trae `tag` (…/tags/<tag>) y `version`
# (…/versions/sha256:…), igual que lo lee preflight.sh.
commit_of() {
  local image=$1 package=${1%@*} digest=${1#*@} commits
  commits=$(gcloud artifacts docker tags list "$package" --format=json \
    | jq -r --arg d "$digest" '.[] | select(.version | endswith("/" + $d)) | .tag | split("/") | last' \
    | sed -nE 's/^([0-9a-f]{40})(-[0-9]+)?$/\1/p' | sort -u)
  [ -n "$commits" ] && [ "$(wc -l <<<"$commits")" = 1 ] || fail "${image##*/} no tiene un único tag de commit de publish"
  printf '%s' "$commits"
}

job=$(gcloud run jobs describe "$MIGRATE_JOB" --region="$REGION" --format=json)
migrate_image=$(jq -r '.spec.template.spec.template.spec.containers[0].image' <<<"$job")
[[ "$migrate_image" == "$AR_REPO/migrate@"* ]] && is_digest_ref "$migrate_image" \
  || fail "$MIGRATE_JOB no usa una imagen migrate del registro por digest"

api_commit=$(commit_of "$API_IMAGE")
migrate_commit=$(commit_of "$migrate_image")
[ "$api_commit" = "$migrate_commit" ] \
  || fail "api es del commit $api_commit y el Job de migraciones tiene la imagen del commit $migrate_commit: ejecutar migrate con la imagen migrate de $api_commit"

last=$(gcloud run jobs executions list --job="$MIGRATE_JOB" --region="$REGION" --limit=1 --format=json | jq -c '.[0] // empty')
[ -n "$last" ] || fail "$MIGRATE_JOB no tiene ejecuciones"
read -r exec_name exec_image ok failed completed <<<"$(jq -r \
  '"\(.metadata.name) \(.spec.template.spec.containers[0].image) \(.status.succeededCount // 0) \(.status.failedCount // 0) \(.status.completionTime // "-")"' <<<"$last")"
[ "$exec_image" = "$migrate_image" ] || fail "la última ejecución de $MIGRATE_JOB ($exec_name) usó otra imagen"
[ "$ok" = 1 ] && [ "$failed" = 0 ] && [ "$completed" != - ] \
  || fail "la última ejecución de $MIGRATE_JOB ($exec_name) no terminó con éxito"

summary "- Correspondencia: api y migrate del commit \`$api_commit\`; migraciones aplicadas en \`$exec_name\`"
log "api y migraciones del commit $api_commit ($exec_name)"
