#!/usr/bin/env bash
# shellcheck source-path=SCRIPTDIR
# Actualiza SOLO la imagen del Job de vencimientos al mismo digest runtime que la API y verifica que
# conserva comando, identidad y límites. No ejecuta el Job ni toca Cloud Scheduler.
# phase=update antes de modificar el Job y phase=verify después: el resumen de despliegue parcial
# distingue un fallo de actualización de un fallo de verificación.
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
require_env REGION EXPIRATIONS_JOB API_IMAGE AR_REPO
is_digest_ref "$API_IMAGE" || fail "API_IMAGE debe ser una referencia por digest del registro"

spec() { gcloud run jobs describe "$EXPIRATIONS_JOB" --region="$REGION" --format=json | jq -c '.spec.template.spec.template.spec | {sa: .serviceAccountName, cmd: ((.containers[0].command // []) + (.containers[0].args // [])), env: [.containers[0].env[]?.name], retries: .maxRetries, timeout: .timeoutSeconds, image: .containers[0].image}'; }
output phase update
before=$(spec)
gcloud run jobs update "$EXPIRATIONS_JOB" --region="$REGION" --image="$API_IMAGE" --quiet
output phase verify
after=$(spec)
[ "$(jq -r '.image' <<<"$after")" = "$API_IMAGE" ] || fail "$EXPIRATIONS_JOB no quedó con el digest de la API"
[ "$(jq -c 'del(.image)' <<<"$after")" = "$(jq -c 'del(.image)' <<<"$before")" ] || fail "$EXPIRATIONS_JOB cambió algo más que la imagen: $before → $after"
[ "$(jq -r '.cmd | join(" ")' <<<"$after")" = "node dist/jobs/runExpirations.js" ] || fail "comando de $EXPIRATIONS_JOB inesperado"
output phase done
summary "- Job expirations: \`${API_IMAGE##*/}\` (mismo digest que la API), comando y identidad sin cambios"
log "expirations actualizado"
