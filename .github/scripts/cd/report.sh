#!/usr/bin/env bash
# shellcheck source-path=SCRIPTDIR
# Resumen final del CD (corre siempre): resultado de cada etapa, recursos modificados, evidencia sin datos
# sensibles y comandos de rollback con los valores previos reales. Entrada: RESULTS = toJSON(needs).
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
require_env RESULTS MODE COMMIT_SHA EVIDENCE_DIR PROJECT_ID REGION SERVICE MIGRATE_JOB EXPIRATIONS_JOB HOSTING_SITE

r() { jq -r --arg j "$1" '.[$j].result // "n/a"' <<<"$RESULTS"; }
o() { jq -r --arg j "$1" --arg k "$2" '.[$j].outputs[$k] // ""' <<<"$RESULTS"; }

summary "## Resultado del CD de staging (modo $MODE, commit \`$COMMIT_SHA\`)"
summary ""
summary "| Etapa | Resultado | Modifica staging |"
summary "|---|---|---|"
for job in guard backend-ci frontend-ci docker-ci scan build-web preflight publish migrate deploy-api update-expirations deploy-hosting; do
  case $job in
    publish) mod="Artifact Registry (imágenes nuevas, sin tocar las anteriores)" ;;
    migrate) mod="Job migrate (imagen) y **esquema de la base**" ;;
    deploy-api) mod="Servicio (revisión nueva; tráfico solo tras el smoke)" ;;
    update-expirations) mod="Job expirations (imagen)" ;;
    deploy-hosting) mod="Hosting (versión publicada)" ;;
    *) mod="no" ;;
  esac
  summary "| $job | $(r "$job") | $mod |"
done

prev_rev=$(o preflight prev-revision)
prev_migrate=$(o preflight prev-migrate-image)
prev_exp=$(o preflight prev-expirations-image)
prev_hosting=$(o preflight prev-hosting-version)
mkdir -p "$EVIDENCE_DIR"
jq -n --arg mode "$MODE" --arg sha "$COMMIT_SHA" --argjson results "$RESULTS" \
  '{modo: $mode, commit: $sha,
    etapas: ($results | with_entries(.value = .value.result)),
    previo: $results.preflight.outputs,
    publicado: $results.publish.outputs,
    api: $results["deploy-api"].outputs,
    hosting: $results["deploy-hosting"].outputs}' > "$EVIDENCE_DIR/despliegue.json"

if [ "$MODE" = deploy ] && [ -n "$prev_rev" ]; then
  summary ""
  summary "### Rollback (revisar antes de ejecutar; la base de datos NO se revierte)"
  summary '```bash'
  [ "$(r deploy-api)" != skipped ] && summary "gcloud run services update-traffic $SERVICE --region=$REGION --to-revisions=$prev_rev=100"
  [ "$(r deploy-api)" = failure ] && summary "gcloud run services update-traffic $SERVICE --region=$REGION --remove-tags=candidate   # revisión candidata sin tráfico"
  [ "$(r update-expirations)" != skipped ] && summary "gcloud run jobs update $EXPIRATIONS_JOB --region=$REGION --image=$prev_exp"
  [ "$(r migrate)" != skipped ] && summary "gcloud run jobs update $MIGRATE_JOB --region=$REGION --image=$prev_migrate   # solo la imagen; no ejecutar"
  [ "$(r deploy-hosting)" != skipped ] && summary "npx firebase-tools@\$FIREBASE_TOOLS_VERSION hosting:clone $HOSTING_SITE:@${prev_hosting##*/} $HOSTING_SITE:live --project $PROJECT_ID"
  summary '```'
  # Rollback a una versión sin sesiones persistidas: docs/architecture/identidad-y-acceso.md
  summary "**Si la versión anterior es previa a D4.2 (JWT):** API y Hosting solo funcionan si se revierten juntos, y no hay que volver si ya se restableció alguna contraseña: esa versión no reconoce Argon2id. En ese caso, corregir hacia adelante."
  summary ""
  summary "Si \`migrate\` aplicó migraciones, volver a la revisión anterior solo es seguro si esas migraciones son compatibles con ella (ver docs/cloud/g5/despliegue-continuo.md)."
fi

if [ "$(r deploy-api)" = success ]; then
  summary ""
  summary "### Verificación de observabilidad (operador con acceso de lectura a Cloud Logging)"
  summary '```text'
  summary "resource.type=\"cloud_run_revision\" AND resource.labels.revision_name=\"$(o deploy-api new-revision)\" AND jsonPayload.requestId:*"
  summary '```'
  summary "Confirmar: JSON con severity, requestId igual a X-Request-Id, campo trace del log de la app igual al del log de requests y escaneo de __session/Bearer/password sin coincidencias. El deployer no tiene lectura de logs."
fi
log "resumen escrito"
