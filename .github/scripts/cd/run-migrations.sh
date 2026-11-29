#!/usr/bin/env bash
# shellcheck source-path=SCRIPTDIR
# Actualiza la imagen del Job de migraciones (solo la imagen) y lo ejecuta esperando el resultado.
# Falla si la ejecución no termina con 1 tarea exitosa y 0 fallidas. Nunca ejecuta migrate dev, db push,
# reset ni seeds: el Job corre el CMD de la imagen (prisma migrate deploy).
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
require_env REGION MIGRATE_JOB MIGRATE_IMAGE AR_REPO
is_digest_ref "$MIGRATE_IMAGE" || fail "MIGRATE_IMAGE debe ser una referencia por digest del registro"

running=$(gcloud run jobs executions list --job="$MIGRATE_JOB" --region="$REGION" --limit=20 --format=json \
  | jq '[.[] | select((.status.completionTime // "") == "")] | length')
[ "$running" = 0 ] || fail "$MIGRATE_JOB tiene ejecuciones en curso"

spec() { gcloud run jobs describe "$MIGRATE_JOB" --region="$REGION" --format=json | jq -c '.spec.template.spec.template.spec | {sa: .serviceAccountName, cmd: ((.containers[0].command // []) + (.containers[0].args // [])), env: [.containers[0].env[]?.name], retries: .maxRetries, timeout: .timeoutSeconds, image: .containers[0].image}'; }
before=$(spec)
gcloud run jobs update "$MIGRATE_JOB" --region="$REGION" --image="$MIGRATE_IMAGE" --quiet
after=$(spec)
[ "$(jq -r '.image' <<<"$after")" = "$MIGRATE_IMAGE" ] || fail "$MIGRATE_JOB quedó con otra imagen"
[ "$(jq -c 'del(.image)' <<<"$after")" = "$(jq -c 'del(.image)' <<<"$before")" ] || fail "$MIGRATE_JOB cambió algo más que la imagen"
summary "- Job migrate actualizado a \`${MIGRATE_IMAGE##*/}\`"

set +e
execution=$(gcloud run jobs execute "$MIGRATE_JOB" --region="$REGION" --wait --format='value(metadata.name)')
rc=$?
set -e
[ -n "$execution" ] || execution=$(gcloud run jobs executions list --job="$MIGRATE_JOB" --region="$REGION" --limit=1 --format='value(metadata.name)')
result=$(gcloud run jobs executions describe "$execution" --region="$REGION" --format=json \
  | jq -r '"\(.status.succeededCount // 0) \(.status.failedCount // 0) \(.status.completionTime // "")"')
read -r ok failed completed <<<"$result"
output migrate-execution "$execution"
summary "- Ejecución \`$execution\`: exitosas=$ok, fallidas=$failed (exit $rc)"
[ "$rc" = 0 ] && [ "$ok" = 1 ] && [ "$failed" = 0 ] && [ -n "$completed" ] \
  || fail "la migración no terminó con éxito ($execution: exit $rc, exitosas=$ok, fallidas=$failed). No se continúa."
log "migraciones aplicadas: $execution"
