#!/usr/bin/env bash
# shellcheck source-path=SCRIPTDIR
# Promueve la revisión candidata al 100 % del tráfico (solo después del smoke test) y lo verifica.
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
require_env REGION SERVICE NEW_REVISION PREV_REVISION API_IMAGE

gcloud run services update-traffic "$SERVICE" --region="$REGION" --to-revisions="$NEW_REVISION=100" --quiet

svc=$(gcloud run services describe "$SERVICE" --region="$REGION" --format=json)
serving=$(jq -r '[.status.traffic[] | select((.percent // 0) > 0) | "\(.revisionName)=\(.percent)"] | join(",")' <<<"$svc")
[ "$serving" = "$NEW_REVISION=100" ] || fail "distribución de tráfico inesperada: $serving"
[ "$(jq -r '.status.conditions[] | select(.type=="Ready") | .status' <<<"$svc")" = True ] || fail "$SERVICE no quedó Ready"
[ "$(gcloud run revisions describe "$NEW_REVISION" --region="$REGION" --format='value(spec.containers[0].image)')" = "$API_IMAGE" ] \
  || fail "la revisión promovida no usa el digest publicado"
summary "- Tráfico: \`$NEW_REVISION\` = 100 % (antes \`$PREV_REVISION\`)"

# Limpieza del traffic tag temporal: la revisión promovida ya se sirve por la URL principal.
gcloud run services update-traffic "$SERVICE" --region="$REGION" --remove-tags=candidate --quiet
svc=$(gcloud run services describe "$SERVICE" --region="$REGION" --format=json)
jq -e '[.status.traffic[] | select(.tag == "candidate")] | length == 0' <<<"$svc" >/dev/null || fail "el tag candidate no se eliminó"
serving=$(jq -r '[.status.traffic[] | select((.percent // 0) > 0) | "\(.revisionName)=\(.percent)"] | join(",")' <<<"$svc")
[ "$serving" = "$NEW_REVISION=100" ] || fail "la limpieza del tag alteró el tráfico: $serving"
summary "- Tag \`candidate\` eliminado"
log "promovida: $NEW_REVISION"
