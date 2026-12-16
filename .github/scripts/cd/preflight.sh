#!/usr/bin/env bash
# shellcheck source-path=SCRIPTDIR
# Preflight del CD de staging: SOLO LECTURA. Comprueba identidad, proyecto y recursos; registra el estado
# previo (para rollback) y revisa las migraciones nuevas respecto de la imagen que usa hoy el Job migrate.
# Escribe "$EVIDENCE_DIR/estado-previo.json" (sin valores sensibles) y salidas del step.
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
require_env PROJECT_ID REGION SERVICE SERVICE_URL MIGRATE_JOB EXPIRATIONS_JOB AR_REPO DEPLOYER_SA HOSTING_SITE EVIDENCE_DIR

account=$(gcloud config get-value account 2>/dev/null)
[ "$account" = "$DEPLOYER_SA" ] || fail "identidad inesperada: '$account' (se esperaba $DEPLOYER_SA)"
project=$(gcloud config get-value project 2>/dev/null)
[ "$project" = "$PROJECT_ID" ] || fail "proyecto inesperado: '$project'"
log "identidad: $account | proyecto: $project | región: $REGION"

# --- Servicio: revisión activa, tráfico, imagen y ausencia de rollout en curso
svc=$(gcloud run services describe "$SERVICE" --region="$REGION" --format=json)
ready=$(jq -r '.status.conditions[] | select(.type=="Ready") | .status' <<<"$svc")
created=$(jq -r '.status.latestCreatedRevisionName' <<<"$svc")
readyrev=$(jq -r '.status.latestReadyRevisionName' <<<"$svc")
[ "$ready" = True ] || fail "$SERVICE no está Ready"
[ "$created" = "$readyrev" ] || fail "hay una revisión en curso ($created) distinta de la última lista ($readyrev)"
serving=$(jq -r '[.status.traffic[] | select((.percent // 0) > 0)]' <<<"$svc")
[ "$(jq 'length' <<<"$serving")" = 1 ] || fail "el tráfico está dividido entre revisiones; no se despliega sobre un estado intermedio"
prev_rev=$(jq -r '.[0].revisionName' <<<"$serving")
[ "$(jq -r '.[0].percent' <<<"$serving")" = 100 ] || fail "la revisión activa no tiene el 100 % del tráfico"
prev_api=$(jq -r '.spec.template.spec.containers[0].image' <<<"$svc")
web_sa=$(jq -r '.spec.template.spec.serviceAccountName' <<<"$svc")
# Audiencia del ID token del smoke test: la URL principal del servicio real (status.url), también para
# la URL con traffic tag. SERVICE_URL (la del smoke tras promover) debe ser una de las URLs del servicio.
status_url=$(jq -r '.status.url' <<<"$svc")
[[ "$status_url" =~ ^https://[a-z0-9-]+\.[a-z0-9.-]+\.run\.app$ ]] || fail "status.url inesperada: '$status_url'"
jq -e --arg u "$SERVICE_URL" '(.metadata.annotations["run.googleapis.com/urls"] // "[]") | fromjson | index($u) != null' <<<"$svc" >/dev/null \
  || fail "$SERVICE_URL no es una URL del servicio $SERVICE"

# --- Jobs: imagen, identidad, comando y ejecuciones activas
job_field() { gcloud run jobs describe "$1" --region="$REGION" --format=json | jq -r "$2"; }
prev_migrate=$(job_field "$MIGRATE_JOB" '.spec.template.spec.template.spec.containers[0].image')
prev_expirations=$(job_field "$EXPIRATIONS_JOB" '.spec.template.spec.template.spec.containers[0].image')
exp_cmd=$(job_field "$EXPIRATIONS_JOB" '.spec.template.spec.template.spec.containers[0] | ((.command // []) + (.args // [])) | join(" ")')
[ "$exp_cmd" = "node dist/jobs/runExpirations.js" ] || fail "comando inesperado en $EXPIRATIONS_JOB: '$exp_cmd'"
for job in "$MIGRATE_JOB" "$EXPIRATIONS_JOB"; do
  running=$(gcloud run jobs executions list --job="$job" --region="$REGION" --limit=20 --format=json \
    | jq '[.[] | select((.status.completionTime // "") == "")] | length')
  [ "$running" = 0 ] || fail "$job tiene $running ejecución(es) en curso"
done

# --- Hosting: versión publicada (para rollback)
token=$(gcloud auth print-access-token)
prev_hosting=$(curl -fsS -H "Authorization: Bearer $token" -H "x-goog-user-project: $PROJECT_ID" \
  "https://firebasehosting.googleapis.com/v1beta1/sites/$HOSTING_SITE/channels/live/releases?pageSize=1" \
  | jq -r '.releases[0].version.name // ""')
unset token
[ -n "$prev_hosting" ] || fail "no se pudo obtener la versión publicada de Hosting"

# --- Migraciones nuevas respecto del commit de la imagen que usa hoy el Job migrate
migrate_digest=${prev_migrate##*@}
tags=$(gcloud artifacts docker tags list "$AR_REPO/migrate" --format=json \
  | jq -r --arg d "$migrate_digest" '.[] | select(.version | endswith($d)) | .tag | split("/") | last')
base_commit=""
for tag in $tags; do
  candidate=$(sed -nE 's/^(.*-)?([0-9a-f]{12,40})$/\2/p' <<<"$tag")
  [ -n "$candidate" ] && base_commit=$(git rev-parse --verify --quiet "${candidate}^{commit}" || true)
  [ -n "$base_commit" ] && break
done
[ -n "$base_commit" ] || fail "no se pudo resolver el commit de la imagen migrate desplegada ($migrate_digest, tags: ${tags:-ninguno})"
bash "$(dirname "$0")/check-migrations.sh" "$base_commit" HEAD

mkdir -p "$EVIDENCE_DIR"
jq -n --arg sha "$(git rev-parse HEAD)" --arg prev_rev "$prev_rev" --arg prev_api "$prev_api" \
  --arg prev_migrate "$prev_migrate" --arg prev_expirations "$prev_expirations" --arg prev_hosting "$prev_hosting" \
  --arg web_sa "$web_sa" --arg status_url "$status_url" --arg base_commit "$base_commit" \
  '{commit: $sha, previo: {revision: $prev_rev, api: $prev_api, migrate: $prev_migrate, expirations: $prev_expirations,
    hosting_version: $prev_hosting, migrate_commit: $base_commit}, servicio: {url: $status_url, service_account: $web_sa}}' \
  > "$EVIDENCE_DIR/estado-previo.json"

output prev-revision "$prev_rev"
output prev-api-image "$prev_api"
output prev-migrate-image "$prev_migrate"
output prev-expirations-image "$prev_expirations"
output prev-hosting-version "$prev_hosting"
output service-url "$status_url"
output web-sa "$web_sa"
summary "### Preflight (solo lectura)"
summary "- Identidad: \`$account\` · proyecto \`$project\` · región \`$REGION\`"
summary "- API: revisión \`$prev_rev\` (100 %), imagen \`${prev_api##*/}\`"
summary "- Jobs: migrate \`${prev_migrate##*/}\` · expirations \`${prev_expirations##*/}\` (sin ejecuciones en curso)"
summary "- Hosting: versión publicada \`${prev_hosting##*/}\`"
summary "- Migraciones: base \`${base_commit:0:12}\` (commit de la imagen migrate desplegada)"
log "preflight OK"
