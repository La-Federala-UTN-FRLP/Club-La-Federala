#!/usr/bin/env bash
# shellcheck source-path=SCRIPTDIR
# Despliega la imagen runtime como revisión NUEVA SIN TRÁFICO (tag "candidate") y verifica que quede Ready,
# con el digest, la identidad y GOOGLE_CLOUD_PROJECT esperados. La revisión anterior conserva el 100 %.
# Solo cambia la imagen y agrega/actualiza GOOGLE_CLOUD_PROJECT (--update-env-vars no toca las demás
# variables ni los secretos). Red, VPC, ingress, IAM, escalado, recursos y timeouts se heredan.
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
require_env PROJECT_ID REGION SERVICE API_IMAGE AR_REPO PREV_REVISION WEB_SA
is_digest_ref "$API_IMAGE" || fail "API_IMAGE debe ser una referencia por digest del registro"

gcloud run deploy "$SERVICE" --region="$REGION" --image="$API_IMAGE" \
  --update-env-vars="GOOGLE_CLOUD_PROJECT=$PROJECT_ID" --no-traffic --tag=candidate --quiet

svc=$(gcloud run services describe "$SERVICE" --region="$REGION" --format=json)
new_rev=$(jq -r '.status.latestCreatedRevisionName' <<<"$svc")
[ -n "$new_rev" ] && [ "$new_rev" != "$PREV_REVISION" ] || fail "no se creó una revisión nueva (latestCreated: $new_rev)"
output new-revision "$new_rev"

revision_ready() {
  [ "$(gcloud run revisions describe "$new_rev" --region="$REGION" --format=json \
    | jq -r '.status.conditions[] | select(.type=="Ready") | .status')" = True ]
}
retry 30 10 revision_ready || fail "la revisión $new_rev no quedó Ready"

rev=$(gcloud run revisions describe "$new_rev" --region="$REGION" --format=json)
[ "$(jq -r '.spec.containers[0].image' <<<"$rev")" = "$API_IMAGE" ] || fail "$new_rev no usa el digest publicado"
[ "$(jq -r '.spec.serviceAccountName' <<<"$rev")" = "$WEB_SA" ] || fail "$new_rev cambió de service account"
[ "$(jq -r '.spec.containers[0].env[]? | select(.name=="GOOGLE_CLOUD_PROJECT") | .value' <<<"$rev")" = "$PROJECT_ID" ] \
  || fail "$new_rev no tiene GOOGLE_CLOUD_PROJECT=$PROJECT_ID"

svc=$(gcloud run services describe "$SERVICE" --region="$REGION" --format=json)
serving=$(jq -r '[.status.traffic[] | select((.percent // 0) > 0) | "\(.revisionName)=\(.percent)"] | join(",")' <<<"$svc")
[ "$serving" = "$PREV_REVISION=100" ] || fail "el tráfico cambió durante el despliegue sin tráfico: $serving"
candidate_url=$(jq -r '.status.traffic[] | select(.tag=="candidate") | .url' <<<"$svc")
[[ "$candidate_url" =~ ^https://candidate---[a-z0-9-]+\.[a-z0-9.-]+\.run\.app$ ]] || fail "URL de la revisión candidata inesperada: '$candidate_url'"
output candidate-url "$candidate_url"
summary "### API"
summary "- Revisión candidata \`$new_rev\` Ready, sin tráfico; \`$PREV_REVISION\` conserva el 100 %"
log "candidata lista: $new_rev"
