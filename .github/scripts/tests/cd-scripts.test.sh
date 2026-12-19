#!/usr/bin/env bash
# Tests de los scripts del CD con binarios falsos (gcloud, docker, curl): ningún caso usa red ni GCP.
# Requiere bash, git y jq. Uso: bash .github/scripts/tests/cd-scripts.test.sh
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../../.." && pwd)
CD="$ROOT/.github/scripts/cd"
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
pass=0; failed=0

# ---------- binarios falsos ----------
mkdir -p "$WORK/bin"
cat > "$WORK/bin/gcloud" <<'EOF'
#!/usr/bin/env bash
S=$FAKE_STATE; echo "gcloud $*" >> "$S/calls"
args="$*"
case "$args" in
  "config get-value account") echo "${FAKE_ACCOUNT:-dep@p.iam}" ;;
  "config get-value project") echo "${FAKE_PROJECT:-p-test-123}" ;;
  "auth print-access-token") echo token-de-prueba ;;
  "run services describe"*)
    [ "${FAKE_SERVICE_DESCRIBE_RC:-0}" = 0 ] || { echo "gcloud falso: no se pudo leer el servicio" >&2; exit "$FAKE_SERVICE_DESCRIBE_RC"; }
    cat "$S/service.json" ;;
  "run services update-traffic"*"--remove-tags=candidate"*)
    [ "${FAKE_TAG_STUCK:-0}" = 1 ] && exit 0
    jq '.status.traffic |= map(select(.tag != "candidate"))' "$S/service.json" > "$S/t" && mv "$S/t" "$S/service.json" ;;
  "run services update-traffic"*)
    rev=$(sed -E 's/.*--to-revisions=([^=]+)=100.*/\1/' <<<"$args")
    # Como Cloud Run: el traffic tag sigue apuntando a la revisión hasta que se elimina.
    if [ "${FAKE_SPLIT:-0}" = 1 ]; then t="[{\"revisionName\":\"$rev\",\"percent\":50},{\"revisionName\":\"svc-old\",\"percent\":50}]"
    else t="[{\"revisionName\":\"$rev\",\"percent\":100},{\"revisionName\":\"$rev\",\"percent\":0,\"tag\":\"candidate\",\"url\":\"https://candidate---svc-abc123-rj.a.run.app\"}]"; fi
    jq --argjson t "$t" '.status.traffic = $t' "$S/service.json" > "$S/t" && mv "$S/t" "$S/service.json" ;;
  "run deploy"*)
    img=$(sed -E 's/.*--image=([^ ]+).*/\1/' <<<"$args")
    echo "$img" > "$S/deployed-image"
    pct=100; [ "${FAKE_DEPLOY_SHIFTS_TRAFFIC:-0}" = 1 ] && pct=0
    jq --argjson p "$pct" '.status.latestCreatedRevisionName = "svc-new" | .status.traffic = [{"revisionName":"svc-old","percent":$p},{"revisionName":"svc-new","percent":(100-$p),"tag":"candidate","url":"https://candidate---svc-abc123-rj.a.run.app"}]' "$S/service.json" > "$S/t" && mv "$S/t" "$S/service.json" ;;
  "run revisions describe svc-new --region=r --format=value(spec.containers[0].image)") cat "$S/deployed-image" ;;
  "run revisions describe svc-new"*)
    jq -n --arg img "$(cat "$S/deployed-image")" --arg ready "${FAKE_REV_READY:-True}" --arg sa "${FAKE_REV_SA:-web@p.iam}" \
      '{status:{conditions:[{type:"Ready",status:$ready}]},spec:{serviceAccountName:$sa,containers:[{image:$img,env:[{name:"GOOGLE_CLOUD_PROJECT",value:"p-test-123"},{name:"NODE_ENV",value:"production"}]}]}}' ;;
  "run jobs describe "*)
    [ "${FAKE_JOB_DESCRIBE_RC:-0}" = 0 ] || { echo "gcloud falso: no se pudo leer el Job" >&2; exit "$FAKE_JOB_DESCRIBE_RC"; }
    if [ -f "$S/job-updated" ] && [ "${FAKE_JOB_DESCRIBE_AFTER_UPDATE_RC:-0}" != 0 ]; then
      echo "gcloud falso: no se pudo verificar el Job" >&2; exit "$FAKE_JOB_DESCRIBE_AFTER_UPDATE_RC"
    fi
    job=$(awk '{print $4}' <<<"$args"); cat "$S/job-$job.json" ;;
  "run jobs update "*)
    [ "${FAKE_JOB_UPDATE_RC:-0}" = 0 ] || { echo "gcloud falso: update del Job falló" >&2; exit "$FAKE_JOB_UPDATE_RC"; }
    job=$(awk '{print $4}' <<<"$args"); img=$(sed -E 's/.*--image=([^ ]+).*/\1/' <<<"$args")
    [ "${FAKE_UPDATE_KEEP_IMAGE:-0}" = 1 ] && img=$(jq -r '.spec.template.spec.template.spec.containers[0].image' "$S/job-$job.json")
    jq --arg i "$img" --arg sa "${FAKE_UPDATE_SA:-}" --arg cmd "${FAKE_UPDATE_CMD:-}" \
      '.spec.template.spec.template.spec.containers[0].image = $i
       | if $sa != "" then .spec.template.spec.template.spec.serviceAccountName = $sa else . end
       | if $cmd != "" then .spec.template.spec.template.spec.containers[0].command = [$cmd] | .spec.template.spec.template.spec.containers[0].args = [] else . end' \
      "$S/job-$job.json" > "$S/t" && mv "$S/t" "$S/job-$job.json"
    : > "$S/job-updated" ;;
  "run jobs executions list"*"--limit=1 --format=value(metadata.name)") echo exec-1 ;;
  "run jobs executions list"*) cat "$S/executions.json" ;;
  "run jobs execute"*) echo exec-1; jq -n --argjson ok "${FAKE_EXEC_OK:-1}" --argjson ko "${FAKE_EXEC_FAILED:-0}" '{status:{succeededCount:$ok,failedCount:$ko,completionTime:"2026-11-29T00:00:00Z"}}' > "$S/exec.json"; exit "${FAKE_EXEC_RC:-0}" ;;
  "run jobs executions describe"*) cat "$S/exec.json" ;;
  "artifacts docker tags list"*"value(tag)"*) printf '%s\n' ${FAKE_EXISTING_TAGS:-} ;;
  "artifacts docker tags list"*"--format=json"*) echo "${FAKE_TAGS_JSON:-[]}" ;;
  "artifacts docker images describe"*) exit "${FAKE_DESCRIBE_RC:-0}" ;;
  *) echo "gcloud falso: comando no previsto: $args" >&2; exit 99 ;;
esac
EOF
cat > "$WORK/bin/docker" <<'EOF'
#!/usr/bin/env bash
S=$FAKE_STATE; echo "docker $*" >> "$S/calls"
case "$1 $2" in
  "load -i") n=$(basename "$3" .tar); echo "Loaded image: federala-ci/backend:$n" ;;
  "image inspect")
    if [[ "$*" == *RepoDigests* ]]; then repo=$(sed -E 's#.*/(api|migrate):.*#\1#' <<<"$3"); printf '%s/%s@sha256:%064d\n' "$AR_REPO" "$repo" "${FAKE_DIGEST_SEED:-7}"
    else n=${3##*:}; v="FAKE_ID_$n"; echo "${!v}"; fi ;;
  "tag "*|"push "*) : ;;
  *) case "$1" in tag|push) : ;; *) echo "docker falso: $*" >&2; exit 99 ;; esac ;;
esac
EOF
cat > "$WORK/bin/curl" <<'EOF'
#!/usr/bin/env bash
out=/dev/stdout; hdr=/dev/null; url=""; sent=""
while [ $# -gt 0 ]; do case "$1" in -o) out=$2; shift ;; -D) hdr=$2; shift ;; -H) sent+="$2"$'\n'; shift ;; -w|--max-time|--data) shift ;; -*) ;; *) url=$1 ;; esac; shift; done
uuid=3f2b8c1e-5d4a-4b6e-9f0a-1c2d3e4f5a6b
case "$url" in
  *firebasehosting.googleapis.com*) printf '{"releases":[{"version":{"name":"sites/site/versions/%s"}}]}' "$(cat "$FAKE_STATE/hosting-version" 2>/dev/null || echo v1)" > "$out" ;;
  */health) [ "${FAKE_HEALTH_CODE:-200}" = 200 ] && echo '{"status":"ok"}' > "$out" || echo '{}' > "$out"
            { echo "HTTP/2 ${FAKE_HEALTH_CODE:-200}"; [ "${FAKE_NO_REQID:-0}" = 1 ] || echo "x-request-id: $uuid"; echo "cache-control: no-store"; } > "$hdr"
            printf '%s' "${FAKE_HEALTH_CODE:-200}" ;;
  */api/lotes) code=${FAKE_PROTECTED_CODE:-401}; body='{"success":false,"code":"UNAUTHORIZED","message":"No hay una sesión válida. Iniciá sesión nuevamente."}'
               # Con cookie __session, el backend consulta PostgreSQL: FAKE_DB_CODE simula la base caída (500) o un corte (000).
               if cookie=$(sed -n 's/^Cookie: __session=//p' <<<"$sent") && [ -n "$cookie" ]; then
                 printf '%s' "$cookie" > "$FAKE_STATE/session-cookie"
                 code=${FAKE_DB_CODE:-$code}; [ "$code" = 401 ] || body='{"success":false,"code":"INTERNAL_ERROR"}'
               fi
               echo "$body" > "$out"
               printf 'HTTP/2 %s\r\nx-request-id: %s\r\ncache-control: %s\r\n' "$code" "$uuid" "${FAKE_API_CACHE:-no-store}" > "$hdr"; printf '%s' "$code" ;;
  */api/auth/logout)
    # Como csrfProtection: cabecera propia y Origin igual a FRONTEND_URL.
    if [ "${FAKE_NO_CSRF:-0}" = 1 ] || { grep -qx 'X-CSRF-Protection: 1' <<<"$sent" && grep -qxF "Origin: ${FAKE_FRONTEND_URL:-https://site.web.app}" <<<"$sent"; }; then : > "$out"; printf 204
    else echo '{"success":false,"code":"CSRF_REJECTED"}' > "$out"; printf 403; fi ;;
  */assets/*) cp "$FAKE_SITE/asset.js" "$out"; printf 200 ;;
  *) cp "$FAKE_SITE/index.html" "$out"; printf 200 ;;
esac
EOF
cat > "$WORK/bin/npx" <<'EOF'
#!/usr/bin/env bash
echo "npx $*" >> "$FAKE_STATE/calls"
[ "${FAKE_NPX_RC:-0}" = 0 ] && [ "${FAKE_HOSTING_UNCHANGED:-0}" != 1 ] && echo v2 > "$FAKE_STATE/hosting-version"
exit "${FAKE_NPX_RC:-0}"
EOF
cat > "$WORK/bin/npm" <<'EOF'
#!/usr/bin/env bash
echo "npm $*" >> "$FAKE_STATE/calls"
case "$*" in
  ci) : ;;
  "run build:hosting")
    # Como el guard de config/hosting.js: los mocks deben llegar en false.
    [ "$VITE_REPORTES_MOCK" = false ] && [ "$VITE_AUTH_USE_MOCK" = false ] && [ "$VITE_RBAC_DISABLE_UI" = false ] || { echo "mocks activos" >&2; exit 1; }
    mkdir -p dist/assets
    echo '<html><script src="/assets/index-Ab12.js"></script></html>' > dist/index.html
    printf '%s\n' "${FAKE_BUNDLE:-const a=\"/api\";}" > dist/assets/index-Ab12.js ;;
  *) echo "npm falso: $*" >&2; exit 99 ;;
esac
EOF
chmod +x "$WORK/bin/"*
export PATH="$WORK/bin:$PATH"

# ---------- utilidades ----------
export PROJECT_ID=p-test-123 REGION=r SERVICE=svc MIGRATE_JOB=mj EXPIRATIONS_JOB=ej DEPLOYER_SA=dep@p.iam
export AR_REPO=reg.example-docker.pkg.dev/p-test-123/repo HOSTING_SITE=site CD_RETRY_WAIT=0
export SERVICE_URL=https://svc-123456.r.run.app HOSTING_URL=https://site.web.app
D64=$(printf '%064d' 7)
API_REF="$AR_REPO/api@sha256:$D64"; MIG_REF="$AR_REPO/migrate@sha256:$D64"
reset_state() {
  export FAKE_STATE="$WORK/state-$RANDOM$RANDOM"; mkdir -p "$FAKE_STATE"; : > "$FAKE_STATE/calls"
  export GITHUB_STEP_SUMMARY="$FAKE_STATE/summary" GITHUB_OUTPUT="$FAKE_STATE/output"
  unset FAKE_ACCOUNT FAKE_SPLIT FAKE_DEPLOY_SHIFTS_TRAFFIC FAKE_REV_READY FAKE_REV_SA FAKE_UPDATE_SA FAKE_UPDATE_CMD FAKE_UPDATE_KEEP_IMAGE FAKE_JOB_UPDATE_RC FAKE_JOB_DESCRIBE_RC FAKE_JOB_DESCRIBE_AFTER_UPDATE_RC FAKE_SERVICE_DESCRIBE_RC FAKE_EXEC_OK FAKE_EXEC_FAILED FAKE_EXEC_RC FAKE_EXISTING_TAGS FAKE_HEALTH_CODE FAKE_NO_REQID FAKE_PROTECTED_CODE FAKE_API_CACHE FAKE_NO_CSRF FAKE_FRONTEND_URL FAKE_DB_CODE FAKE_NPX_RC FAKE_HOSTING_UNCHANGED FAKE_BUNDLE FAKE_TAGS_JSON FAKE_TAG_STUCK
  echo '{"metadata":{"annotations":{"run.googleapis.com/urls":"[\"https://svc-123456.r.run.app\",\"https://svc-abc123-rj.a.run.app\"]"}},"status":{"conditions":[{"type":"Ready","status":"True"}],"latestCreatedRevisionName":"svc-old","latestReadyRevisionName":"svc-old","traffic":[{"revisionName":"svc-old","percent":100}],"url":"https://svc-abc123-rj.a.run.app"},"spec":{"template":{"spec":{"serviceAccountName":"web@p.iam","containers":[{"image":"old"}]}}}}' > "$FAKE_STATE/service.json"
  for j in mj ej; do
    cmd='[]'; args='[]'; [ "$j" = ej ] && cmd='["node"]' && args='["dist/jobs/runExpirations.js"]'
    jq -n --argjson c "$cmd" --argjson a "$args" '{spec:{template:{spec:{template:{spec:{serviceAccountName:"job@p.iam",maxRetries:0,timeoutSeconds:600,containers:[{image:"old",command:$c,args:$a,env:[{name:"DATABASE_URL"}]}]}}}}}}' > "$FAKE_STATE/job-$j.json"
  done
  echo '[{"metadata":{"name":"exec-0"},"status":{"completionTime":"2026-11-28T00:00:00Z"}}]' > "$FAKE_STATE/executions.json"
}
check() { # nombre, exit esperado (0 | !0:<fragmento del mensaje de error>), comando...
  local name=$1 want=$2 rc; shift 2
  "$@" > "$FAKE_STATE/out" 2>&1; rc=$?
  if { [ "$want" = 0 ] && [ "$rc" = 0 ]; } || { [ "${want%%:*}" = '!0' ] && [ "$rc" != 0 ] && grep -qF -- "${want#!0:}" "$FAKE_STATE/out"; }; then pass=$((pass + 1)); echo "ok   $name"
  else failed=$((failed + 1)); echo "FAIL $name (exit $rc)"; sed 's/^/     /' "$FAKE_STATE/out" | tail -5; fi
}
called() { grep -q -- "$1" "$FAKE_STATE/calls"; }
not_called() { ! called "$1"; }
not_grep() { ! grep -q -- "$1" "$2"; }
# assert <nombre> <comando...>: el comando debe terminar con éxito.
assert() {
  local name=$1; shift
  if "$@"; then pass=$((pass + 1)); echo "ok   $name"; else failed=$((failed + 1)); echo "FAIL $name"; fi
}

# ---------- guard ----------
reset_state
git -C "$WORK" init -q repo && git -C "$WORK/repo" -c user.email=t@t -c user.name=t commit -q --allow-empty -m base
SHA=$(git -C "$WORK/repo" rev-parse HEAD)
guard() { (cd "$WORK/repo" && env REF=refs/heads/main REPO=La-Federala-UTN-FRLP/Club-La-Federala REPO_ID=967754173 EVENT=workflow_dispatch \
  WORKFLOW_REF=La-Federala-UTN-FRLP/Club-La-Federala/.github/workflows/staging-cd.yml@refs/heads/main MODE=deploy SHA="$SHA" "$@" bash "$CD/guard.sh"); }
check "guard: main + workflow_dispatch + este workflow" 0 guard
check "guard: otra rama" '!0:solo se ejecuta desde main' guard REF=refs/heads/feat/x
check "guard: pull_request" '!0:evento no permitido' guard EVENT=pull_request
check "guard: otro repositorio (fork)" '!0:repositorio no permitido' guard REPO=otro/Club-La-Federala
check "guard: otro ID de repositorio" '!0:ID de repositorio no permitido' guard REPO_ID=1
check "guard: otro workflow" '!0:workflow no permitido' guard WORKFLOW_REF=La-Federala-UTN-FRLP/Club-La-Federala/.github/workflows/otro.yml@refs/heads/main
check "guard: modo arbitrario" '!0:modo no permitido' guard MODE=produccion
check "guard: checkout distinto del evento" '!0:no es el commit del evento' guard SHA=0000000000000000000000000000000000000001

# ---------- check-migrations ----------
M="$WORK/mig"; git init -q "$M"; gm() { git -C "$M" -c user.email=t@t -c user.name=t "$@"; }
mkdir -p "$M/Backend/prisma/migrations/20260101_a" && echo 'CREATE TABLE "A" (id int);' > "$M/Backend/prisma/migrations/20260101_a/migration.sql"
gm add -A && gm commit -q -m base && BASE=$(gm rev-parse HEAD)
mig() { (cd "$M" && bash "$CD/check-migrations.sh" "$@"); }
check "migraciones: sin cambios" 0 mig "$BASE" HEAD
mkdir -p "$M/Backend/prisma/migrations/20260102_b" && echo 'ALTER TABLE "A" ADD COLUMN "b" text;' > "$M/Backend/prisma/migrations/20260102_b/migration.sql"
gm add -A && gm commit -q -m aditiva
check "migraciones: nueva aditiva" 0 mig "$BASE" HEAD
mkdir -p "$M/Backend/prisma/migrations/20260103_c" && echo 'ALTER TABLE "A" DROP COLUMN "b";' > "$M/Backend/prisma/migrations/20260103_c/migration.sql"
gm add -A && gm commit -q -m destructiva
check "migraciones: DROP COLUMN sin aprobación bloquea" '!0:sin estrategia aprobada' mig "$BASE" HEAD
mkdir -p "$M/.github/cd" && echo '20260103_c  # aprobada en el PR' > "$M/.github/cd/migraciones-aprobadas.txt"
check "migraciones: DROP COLUMN aprobada" 0 mig "$BASE" HEAD
echo '-- cambio' >> "$M/Backend/prisma/migrations/20260101_a/migration.sql"; gm add -A && gm commit -q -m historica
check "migraciones: modificar una histórica bloquea" '!0:se modificaron migraciones existentes' mig "$BASE" HEAD

# ---------- run-migrations ----------
reset_state
check "migrate: ejecución exitosa" 0 env MIGRATE_IMAGE="$MIG_REF" bash "$CD/run-migrations.sh"
reset_state; export FAKE_EXEC_RC=1 FAKE_EXEC_OK=0 FAKE_EXEC_FAILED=1
check "migrate: ejecución fallida corta el CD" '!0:no terminó con éxito' env MIGRATE_IMAGE="$MIG_REF" bash "$CD/run-migrations.sh"
reset_state; export FAKE_EXEC_RC=0 FAKE_EXEC_OK=0 FAKE_EXEC_FAILED=1
check "migrate: exit 0 pero tarea fallida también corta" '!0:no terminó con éxito' env MIGRATE_IMAGE="$MIG_REF" bash "$CD/run-migrations.sh"
reset_state; echo '[{"metadata":{"name":"exec-9"},"status":{}}]' > "$FAKE_STATE/executions.json"
check "migrate: ejecución en curso impide actualizar" '!0:ejecuciones en curso' env MIGRATE_IMAGE="$MIG_REF" bash "$CD/run-migrations.sh"
assert "migrate: con ejecución en curso no se actualizó el Job" not_called "run jobs update"
reset_state; export FAKE_UPDATE_SA=otra@p.iam
check "migrate: cambio de identidad del Job detectado" '!0:cambió algo más que la imagen' env MIGRATE_IMAGE="$MIG_REF" bash "$CD/run-migrations.sh"
reset_state
check "migrate: imagen por tag (no digest) rechazada" '!0:referencia por digest' env MIGRATE_IMAGE="$AR_REPO/migrate:latest" bash "$CD/run-migrations.sh"

# ---------- API: candidata, smoke y promoción ----------
reset_state
check "api: candidata sin tráfico Ready" 0 env API_IMAGE="$API_REF" PREV_REVISION=svc-old WEB_SA=web@p.iam bash "$CD/deploy-api-candidate.sh"
assert "api: URL de la candidata publicada" grep -q 'candidate-url=https://candidate---' "$GITHUB_OUTPUT"
reset_state; export FAKE_REV_READY=False
check "api: revisión que no queda Ready corta" '!0:no quedó Ready' env API_IMAGE="$API_REF" PREV_REVISION=svc-old WEB_SA=web@p.iam bash "$CD/deploy-api-candidate.sh"
reset_state; export FAKE_DEPLOY_SHIFTS_TRAFFIC=1
check "api: si el deploy movió tráfico, corta" '!0:el tráfico cambió' env API_IMAGE="$API_REF" PREV_REVISION=svc-old WEB_SA=web@p.iam bash "$CD/deploy-api-candidate.sh"
reset_state; export FAKE_REV_SA=otra@p.iam
check "api: cambio de service account detectado" '!0:cambió de service account' env API_IMAGE="$API_REF" PREV_REVISION=svc-old WEB_SA=web@p.iam bash "$CD/deploy-api-candidate.sh"

reset_state; U=https://candidate---svc-abc123-rj.a.run.app
check "smoke: 200 + X-Request-Id + 401 protegido + CSRF + PostgreSQL" 0 env ID_TOKEN=x bash "$CD/smoke-backend.sh" "$U"
assert "smoke: sesión de prueba con formato base64url de 43 caracteres" grep -qxE '[A-Za-z0-9_-]{43}' "$FAKE_STATE/session-cookie"
assert "smoke: la sesión de prueba no aparece en la salida" not_grep "$(cat "$FAKE_STATE/session-cookie")" "$FAKE_STATE/out"
reset_state; export FAKE_DB_CODE=500
check "smoke: PostgreSQL caído (500) falla" '!0:se esperaba 401 UNAUTHORIZED' env ID_TOKEN=x bash "$CD/smoke-backend.sh" "$U"
reset_state; export FAKE_DB_CODE=000
check "smoke: corte de conexión en la consulta de sesión falla" '!0:respondió 000' env ID_TOKEN=x bash "$CD/smoke-backend.sh" "$U"
reset_state; export FAKE_HEALTH_CODE=503
check "smoke: /health 503 falla" '!0:/health respondió 503' env ID_TOKEN=x bash "$CD/smoke-backend.sh" "$U"
reset_state; export FAKE_NO_REQID=1
check "smoke: sin X-Request-Id falla" '!0:sin X-Request-Id' env ID_TOKEN=x bash "$CD/smoke-backend.sh" "$U"
reset_state; export FAKE_PROTECTED_CODE=200
check "smoke: ruta protegida abierta falla" '!0:respondió 200 (se esperaba 401)' env ID_TOKEN=x bash "$CD/smoke-backend.sh" "$U"
reset_state; export FAKE_API_CACHE=public
check "smoke: respuesta de /api cacheable falla" '!0:sin Cache-Control: no-store' env ID_TOKEN=x bash "$CD/smoke-backend.sh" "$U"
reset_state; export FAKE_NO_CSRF=1
check "smoke: escritura sin cabecera CSRF aceptada falla" '!0:se esperaba 403 CSRF_REJECTED' env ID_TOKEN=x bash "$CD/smoke-backend.sh" "$U"
reset_state; export FAKE_FRONTEND_URL=https://otro.web.app
check "smoke: FRONTEND_URL distinta del sitio falla" '!0:revisar FRONTEND_URL' env ID_TOKEN=x bash "$CD/smoke-backend.sh" "$U"
reset_state
check "smoke: URL fuera de run.app rechazada" '!0:URL de backend inesperada' env ID_TOKEN=x bash "$CD/smoke-backend.sh" "https://evil.example.com"

reset_state; echo "$API_REF" > "$FAKE_STATE/deployed-image"
check "promote: 100 % a la candidata" 0 env NEW_REVISION=svc-new PREV_REVISION=svc-old API_IMAGE="$API_REF" bash "$CD/promote-api.sh"
assert "promote: elimina el tag candidate" jq -e '[.status.traffic[] | select(.tag == "candidate")] | length == 0' "$FAKE_STATE/service.json"
reset_state; echo "$API_REF" > "$FAKE_STATE/deployed-image"; export FAKE_TAG_STUCK=1
check "promote: tag candidate que no se elimina falla" '!0:el tag candidate no se eliminó' env NEW_REVISION=svc-new PREV_REVISION=svc-old API_IMAGE="$API_REF" bash "$CD/promote-api.sh"
reset_state; echo "$API_REF" > "$FAKE_STATE/deployed-image"; export FAKE_SPLIT=1
check "promote: tráfico dividido falla" '!0:distribución de tráfico inesperada' env NEW_REVISION=svc-new PREV_REVISION=svc-old API_IMAGE="$API_REF" bash "$CD/promote-api.sh"

# ---------- expirations ----------
reset_state
check "expirations: misma imagen, resto igual" 0 env API_IMAGE="$API_REF" bash "$CD/update-expirations.sh"
assert "expirations: phase=done tras verificar" grep -qx 'phase=done' "$GITHUB_OUTPUT"
reset_state; export FAKE_UPDATE_SA=otra@p.iam
check "expirations: cambio de identidad detectado" '!0:cambió algo más que la imagen' env API_IMAGE="$API_REF" bash "$CD/update-expirations.sh"
assert "expirations: identidad alterada deja phase=verify" grep -qx 'phase=verify' "$GITHUB_OUTPUT"
reset_state; export FAKE_JOB_UPDATE_RC=1
check "expirations: fallo de gcloud update" '!0:update del Job falló' env API_IMAGE="$API_REF" bash "$CD/update-expirations.sh"
assert "expirations: update fallido deja phase=update" grep -qx 'phase=update' "$GITHUB_OUTPUT"
assert "expirations: update fallido no cambia la imagen" jq -e '.spec.template.spec.template.spec.containers[0].image == "old"' "$FAKE_STATE/job-ej.json"
assert "expirations: update fallido no ejecuta el Job" not_called "jobs execute"
reset_state; export FAKE_JOB_DESCRIBE_AFTER_UPDATE_RC=1
check "expirations: no se puede verificar después del update" '!0:no se pudo verificar el Job' env API_IMAGE="$API_REF" bash "$CD/update-expirations.sh"
assert "expirations: describe posterior fallido deja phase=verify" grep -qx 'phase=verify' "$GITHUB_OUTPUT"
reset_state; export FAKE_UPDATE_KEEP_IMAGE=1
check "expirations: update sin cambiar la imagen falla la verificación" '!0:no quedó con el digest de la API' env API_IMAGE="$API_REF" bash "$CD/update-expirations.sh"
reset_state; export FAKE_UPDATE_CMD=otro-comando
check "expirations: comando alterado detectado" '!0:cambió algo más que la imagen' env API_IMAGE="$API_REF" bash "$CD/update-expirations.sh"

# ---------- despliegue parcial (Job de vencimientos) ----------
partial() { env API_IMAGE="$API_REF" NEW_REVISION=svc-new UPDATE_PHASE="${1:-}" bash "$CD/report-partial-expirations.sh"; }
reset_state
check "parcial: informe de solo lectura termina bien" 0 partial update
assert "parcial: no actualiza el Job" not_called "jobs update"
assert "parcial: no ejecuta el Job" not_called "jobs execute"
assert "parcial: no mueve tráfico" not_called "update-traffic"
assert "parcial: no toca Scheduler" not_called "scheduler"
reset_state
check "parcial: fallo de actualización con imagen anterior" 0 partial update
assert "parcial: informa escenario de actualización" grep -q 'falló la actualización del Job' "$GITHUB_STEP_SUMMARY"
assert "parcial: informa imagen esperada" grep -q "$API_REF" "$GITHUB_STEP_SUMMARY"
assert "parcial: informa imagen efectiva anterior" grep -q 'Imagen efectiva del Job:.*old' "$GITHUB_STEP_SUMMARY"
assert "parcial: informa tráfico de la API" grep -q 'svc-old 100 %' "$GITHUB_STEP_SUMMARY"
assert "parcial: informa configuración leída" grep -q 'comando `node dist/jobs/runExpirations.js`' "$GITHUB_STEP_SUMMARY"
assert "parcial: recuperación de actualización menciona deploy" grep -q 'volver a ejecutar `deploy`' "$GITHUB_STEP_SUMMARY"
reset_state
jq --arg i "$API_REF" --arg sa "otra@p.iam" '.spec.template.spec.template.spec.containers[0].image = $i | .spec.template.spec.template.spec.serviceAccountName = $sa' "$FAKE_STATE/job-ej.json" > "$FAKE_STATE/t" && mv "$FAKE_STATE/t" "$FAKE_STATE/job-ej.json"
jq '.status.traffic = [{"revisionName":"svc-new","percent":100}]' "$FAKE_STATE/service.json" > "$FAKE_STATE/t" && mv "$FAKE_STATE/t" "$FAKE_STATE/service.json"
check "parcial: fallo de verificación con identidad alterada" 0 partial verify
assert "parcial: informa escenario de verificación" grep -q 'falló la verificación posterior' "$GITHUB_STEP_SUMMARY"
assert "parcial: verificación informa digest ya aplicado" grep -q 'coincide con el digest esperado' "$GITHUB_STEP_SUMMARY"
assert "parcial: verificación informa identidad leída" grep -q 'otra@p.iam' "$GITHUB_STEP_SUMMARY"
assert "parcial: verificación no pide update ciego de imagen" grep -q 'no repetir a ciegas' "$GITHUB_STEP_SUMMARY"
assert "parcial: verificación no afirma que el Job no se actualizó" not_grep 'no quedó actualizado' "$GITHUB_STEP_SUMMARY"
reset_state
jq --arg i "$API_REF" '.spec.template.spec.template.spec.containers[0].image = $i | .spec.template.spec.template.spec.containers[0].command = ["otro"] | .spec.template.spec.template.spec.containers[0].args = []' "$FAKE_STATE/job-ej.json" > "$FAKE_STATE/t" && mv "$FAKE_STATE/t" "$FAKE_STATE/job-ej.json"
check "parcial: verificación con comando inesperado" 0 partial verify
assert "parcial: informa comando inesperado" grep -q 'comando inesperado' "$GITHUB_STEP_SUMMARY"
assert "parcial: comando inesperado no se recupera solo con --image" grep -q 'no corrige ese desvío' "$GITHUB_STEP_SUMMARY"
reset_state
jq --arg i "$API_REF" '.spec.template.spec.template.spec.containers[0].image = $i' "$FAKE_STATE/job-ej.json" > "$FAKE_STATE/t" && mv "$FAKE_STATE/t" "$FAKE_STATE/job-ej.json"
check "parcial: verificación con imagen ya correcta" 0 partial verify
assert "parcial: imagen correcta y config esperada pide revisar límites" grep -q 'Revisar identidad, reintentos, timeout' "$GITHUB_STEP_SUMMARY"
reset_state; export FAKE_JOB_DESCRIBE_RC=1
check "parcial: estado del Job indeterminado" 0 partial verify
assert "parcial: declara estado indeterminado" grep -q 'no se pudo determinar el estado efectivo del Job' "$GITHUB_STEP_SUMMARY"
assert "parcial: indeterminado no afirma que el Job no se actualizó" not_grep 'no quedó actualizado' "$GITHUB_STEP_SUMMARY"
assert "parcial: indeterminado pide describir antes de actuar" grep -q 'describir el servicio y el Job antes de cualquier acción' "$GITHUB_STEP_SUMMARY"
reset_state; export FAKE_SERVICE_DESCRIBE_RC=1
check "parcial: tráfico de la API ilegible" 0 partial update
assert "parcial: informa que el tráfico no se pudo leer" grep -q 'tráfico actual: no se pudo leer' "$GITHUB_STEP_SUMMARY"
assert "parcial: con tráfico ilegible igual informa imagen del Job" grep -q 'Imagen efectiva del Job:' "$GITHUB_STEP_SUMMARY"
reset_state
jq --arg i "$API_REF" '.spec.template.spec.template.spec.containers[0].image = $i' "$FAKE_STATE/job-ej.json" > "$FAKE_STATE/t" && mv "$FAKE_STATE/t" "$FAKE_STATE/job-ej.json"
check "parcial: sin phase, imagen nueva se trata como verificación" 0 partial
assert "parcial: infiere verificación si la imagen ya coincide" grep -q 'falló la verificación posterior' "$GITHUB_STEP_SUMMARY"

# ---------- check-release-match (producción, solo lectura) ----------
# FAKE_TAGS_JSON imita el formato real de `gcloud artifacts docker tags list --format=json`: cada elemento
# trae `tag` y `version`, sin `name`. Digests distintos para api y migrate: el fake devuelve la misma lista
# para los dos paquetes y el script los separa por digest.
REL_SHA=$(printf 'b%.0s' {1..40}); OTRO_SHA=$(printf 'c%.0s' {1..40})
REL_API="$AR_REPO/api@sha256:$(printf '%064d' 1)"; REL_MIG="$AR_REPO/migrate@sha256:$(printf '%064d' 2)"
tag_json() { # <imagen por digest> <tag>
  printf '{"tag":"%s/tags/%s","version":"%s/versions/%s"}' "${1%@*}" "$2" "${1%@*}" "${1#*@}"
}
rel_exec() { # <imagen> <succeededCount> <failedCount> <completionTime en JSON, o null si sigue en curso>
  jq -n --arg i "$1" --argjson ok "$2" --argjson ko "$3" --argjson ct "$4" \
    '[{metadata:{name:"exec-7"},spec:{template:{spec:{containers:[{image:$i}]}}},status:({succeededCount:$ok,failedCount:$ko} + (if $ct == null then {} else {completionTime:$ct} end))}]' \
    > "$FAKE_STATE/executions.json"
}
rel_state() { # [tag de api] [tag de migrate]; por defecto, los dos del commit REL_SHA
  reset_state
  jq --arg i "$REL_MIG" '.spec.template.spec.template.spec.containers[0].image = $i' "$FAKE_STATE/job-mj.json" > "$FAKE_STATE/t" && mv "$FAKE_STATE/t" "$FAKE_STATE/job-mj.json"
  export FAKE_TAGS_JSON="[$(tag_json "$REL_API" "${1:-$REL_SHA}"),$(tag_json "$REL_MIG" "${2:-$REL_SHA}")]"
  rel_exec "$REL_MIG" 1 0 '"2026-12-01T00:00:00Z"'
}
rel() { env API_IMAGE="${1:-$REL_API}" bash "$CD/check-release-match.sh"; }

rel_state
check "release: api y migrate del mismo commit, migraciones aplicadas" 0 rel
assert "release: resumen con el commit y la ejecución" grep -q "$REL_SHA.*exec-7" "$GITHUB_STEP_SUMMARY"
assert "release: no actualiza el Job" not_called "jobs update"
assert "release: no ejecuta el Job" not_called "jobs execute "
rel_state "$REL_SHA-42" "$REL_SHA-41"
check "release: tags <sha>-<run_id> de republicaciones" 0 rel
rel_state "$OTRO_SHA"
check "release: api y migrate de commits distintos" '!0:ejecutar migrate con la imagen migrate de' rel
rel_state latest
check "release: api sin tag de commit" '!0:no tiene un único tag de commit de publish' rel
rel_state; export FAKE_TAGS_JSON="[$(tag_json "$REL_API" "$REL_SHA"),$(tag_json "$REL_API" "$OTRO_SHA"),$(tag_json "$REL_MIG" "$REL_SHA")]"
check "release: api con tags de dos commits" '!0:no tiene un único tag de commit de publish' rel
rel_state; jq --arg i "$AR_REPO/migrate:latest" '.spec.template.spec.template.spec.containers[0].image = $i' "$FAKE_STATE/job-mj.json" > "$FAKE_STATE/t" && mv "$FAKE_STATE/t" "$FAKE_STATE/job-mj.json"
check "release: Job migrate sin imagen por digest" '!0:no usa una imagen migrate del registro por digest' rel
rel_state; echo '[]' > "$FAKE_STATE/executions.json"
check "release: Job migrate sin ejecuciones" '!0:no tiene ejecuciones' rel
rel_state; rel_exec "$AR_REPO/migrate@sha256:$(printf '%064d' 3)" 1 0 '"2026-12-01T00:00:00Z"'
check "release: última ejecución con otra imagen" '!0:usó otra imagen' rel
rel_state; rel_exec "$REL_MIG" 0 1 '"2026-12-01T00:00:00Z"'
check "release: última ejecución fallida" '!0:no terminó con éxito' rel
rel_state; rel_exec "$REL_MIG" 0 0 null
check "release: última ejecución todavía en curso" '!0:no terminó con éxito' rel
rel_state
check "release: API_IMAGE por tag rechazada" '!0:API_IMAGE debe ser api por digest' rel "$AR_REPO/api:latest"
check "release: API_IMAGE de migrate rechazada" '!0:API_IMAGE debe ser api por digest' rel "$REL_MIG"

# ---------- publish ----------
pub_dir() {
  local d="$WORK/img-$RANDOM"; mkdir -p "$d"; echo runtime > "$d/runtime.tar"; echo migrate > "$d/migrate.tar"
  (cd "$d" && sha256sum runtime.tar migrate.tar > SHA256SUMS); echo "$d"
}
reset_state; export FAKE_ID_runtime=sha256:r1 FAKE_ID_migrate=sha256:m1
pubenv=(EXPECTED_RUNTIME_ID=sha256:r1 EXPECTED_MIGRATE_ID=sha256:m1 COMMIT_SHA="$(printf 'a%.0s' {1..40})" RUN_ID=42)
check "publish: verifica y publica por digest" 0 env IMAGES_DIR="$(pub_dir)" "${pubenv[@]}" bash "$CD/publish-images.sh"
assert "publish: digest api publicado" grep -q "api-image=$AR_REPO/api@sha256:" "$GITHUB_OUTPUT"
reset_state; d=$(pub_dir); echo alterado >> "$d/runtime.tar"
check "publish: archivo alterado (SHA256SUMS) falla" '!0:no coinciden con SHA256SUMS' env IMAGES_DIR="$d" "${pubenv[@]}" bash "$CD/publish-images.sh"
reset_state; export FAKE_ID_runtime=sha256:otro
check "publish: imagen distinta de la validada falla" '!0:no es el validado por Docker CI' env IMAGES_DIR="$(pub_dir)" "${pubenv[@]}" bash "$CD/publish-images.sh"
assert "publish: no se empujó nada" not_called "docker push"
reset_state; SHA40=$(printf 'a%.0s' {1..40}); export FAKE_ID_runtime=sha256:r1 FAKE_EXISTING_TAGS="$AR_REPO/api/tags/$SHA40"
check "publish: tag existente no se mueve (usa <sha>-<run>)" 0 env IMAGES_DIR="$(pub_dir)" "${pubenv[@]}" bash "$CD/publish-images.sh"
assert "publish: empujó <sha>-<run>" called "docker push --quiet $AR_REPO/api:$SHA40-42"

# ---------- verify-hosting ----------
reset_state; export FAKE_SITE="$WORK/site"; mkdir -p "$FAKE_SITE" "$WORK/dist/assets"
echo '<html><script src="/assets/index-Ab12.js"></script><div id="root"></div></html>' > "$WORK/dist/index.html"
echo 'const a="/api";' > "$WORK/dist/assets/index-Ab12.js"
cp "$WORK/dist/index.html" "$FAKE_SITE/index.html"; cp "$WORK/dist/assets/index-Ab12.js" "$FAKE_SITE/asset.js"
check "hosting: sitio = build" 0 bash "$CD/verify-hosting.sh" https://site.web.app "$WORK/dist"
echo '<html>versión anterior</html>' > "$FAKE_SITE/index.html"
check "hosting: sitio con otro index falla" '!0:no sirve el index.html del build' bash "$CD/verify-hosting.sh" https://site.web.app "$WORK/dist"
cp "$WORK/dist/index.html" "$FAKE_SITE/index.html"; echo 'const a="anterior";' > "$FAKE_SITE/asset.js"
check "hosting: asset distinto del build falla" '!0:no es el asset del build' bash "$CD/verify-hosting.sh" https://site.web.app "$WORK/dist"
cp "$WORK/dist/assets/index-Ab12.js" "$FAKE_SITE/asset.js"; export FAKE_PROTECTED_CODE=200
check "hosting: /api sin rewrite a Cloud Run falla" '!0:/api/lotes sin sesión respondió 200' bash "$CD/verify-hosting.sh" https://site.web.app "$WORK/dist"
unset FAKE_PROTECTED_CODE
check "hosting: verificación por HTTP rechazada" '!0:por HTTPS' bash "$CD/verify-hosting.sh" http://site.web.app "$WORK/dist"

# ---------- preflight (solo lectura) ----------
# Repositorio de migraciones del bloque anterior: BASE es el commit de la imagen migrate "desplegada".
pre_state() {
  reset_state
  jq --arg i "$AR_REPO/migrate@sha256:$D64" '.spec.template.spec.template.spec.containers[0].image = $i' "$FAKE_STATE/job-mj.json" > "$FAKE_STATE/t" && mv "$FAKE_STATE/t" "$FAKE_STATE/job-mj.json"
  export FAKE_TAGS_JSON="[{\"tag\":\"$AR_REPO/migrate/tags/g4-${BASE:0:12}\",\"version\":\"$AR_REPO/migrate/versions/sha256:$D64\"}]"
}
pre() { (cd "$M" && env EVIDENCE_DIR="$FAKE_STATE/evidencia" "$@" bash "$CD/preflight.sh"); }
git -C "$M" reset -q --hard HEAD~1   # quita el cambio de la migración histórica
rm -f "$M/.github/cd/migraciones-aprobadas.txt"
pre_state
check "preflight: sin migraciones aprobadas, la destructiva bloquea" '!0:sin estrategia aprobada' pre
mkdir -p "$M/.github/cd" && echo 20260103_c > "$M/.github/cd/migraciones-aprobadas.txt"
pre_state
check "preflight: estado previo registrado" 0 pre
assert "preflight: estado-previo.json con la revisión activa" grep -q '"revision": "svc-old"' "$FAKE_STATE/evidencia/estado-previo.json"
assert "preflight: no modificó recursos" not_called " update"
pre_state; export FAKE_ACCOUNT=persona@example.com
check "preflight: identidad distinta del deployer" '!0:identidad inesperada' pre
pre_state; jq '.status.traffic = [{"revisionName":"svc-old","percent":50},{"revisionName":"svc-x","percent":50}]' "$FAKE_STATE/service.json" > "$FAKE_STATE/t" && mv "$FAKE_STATE/t" "$FAKE_STATE/service.json"
check "preflight: tráfico dividido" '!0:tráfico está dividido' pre
pre_state; jq '.status.latestCreatedRevisionName = "svc-rollout"' "$FAKE_STATE/service.json" > "$FAKE_STATE/t" && mv "$FAKE_STATE/t" "$FAKE_STATE/service.json"
check "preflight: rollout en curso" '!0:revisión en curso' pre
pre_state; echo '[{"metadata":{"name":"exec-9"},"status":{}}]' > "$FAKE_STATE/executions.json"
check "preflight: Job con ejecución en curso" '!0:ejecución(es) en curso' pre
pre_state; export FAKE_TAGS_JSON='[]'
check "preflight: commit desplegado irresoluble (fail-closed)" '!0:no se pudo resolver el commit' pre
pre_state
check "preflight: URL del workflow que no es del servicio" '!0:no es una URL del servicio' pre SERVICE_URL=https://otra-123.r.run.app
pre_state
check "preflight: audiencia = status.url del servicio real" 0 pre
assert "preflight: publica service-url = status.url" grep -qx 'service-url=https://svc-abc123-rj.a.run.app' "$GITHUB_OUTPUT"

# ---------- deploy-hosting ----------
host_state() {
  reset_state; H="$WORK/host-$RANDOM"; mkdir -p "$H/frontend" "$H/artefacto/dist/assets"
  echo '{"hosting":{"site":"site","public":"frontend/dist","rewrites":[{"source":"/api{,/**}","run":{"serviceId":"svc","region":"r"}},{"source":"**","destination":"/index.html"}]}}' > "$H/firebase.json"
  cp "$WORK/dist/index.html" "$H/artefacto/dist/"; cp "$WORK/dist/assets/index-Ab12.js" "$H/artefacto/dist/assets/"
  (cd "$H/artefacto" && find dist -type f -print0 | sort -z | xargs -0 sha256sum > SHA256SUMS)
  cp "$WORK/dist/index.html" "$FAKE_SITE/index.html"
}
hosting() { (cd "$H" && env DIST_DIR="$H/artefacto" HOSTING_URL=https://site.web.app \
  PREV_HOSTING_VERSION=sites/site/versions/v1 FIREBASE_TOOLS_VERSION=0.0.0 COMMIT_SHA="$SHA" RUN_ID=42 bash "$CD/deploy-hosting.sh"); }
host_state
check "hosting: build verificado, deploy y sitio comprobado" 0 hosting
assert "hosting: solo --only hosting" called "deploy --only hosting --project p-test-123"
host_state; echo 'alterado' >> "$H/artefacto/dist/index.html"
check "hosting: build alterado no se publica" '!0:no coincide con su SHA256SUMS' hosting
assert "hosting: con build alterado no se llamó a firebase" not_called "npx"
host_state; jq '.hosting.rewrites |= reverse' "$H/firebase.json" > "$H/t" && mv "$H/t" "$H/firebase.json"
check "hosting: rewrite de /api después del de la SPA no se publica" '!0:no envía /api a svc' hosting
assert "hosting: con el rewrite mal ordenado no se llamó a firebase" not_called "npx"
host_state; export FAKE_NPX_RC=1
check "hosting: error de firebase corta" '!0:firebase deploy falló' hosting
host_state; export FAKE_HOSTING_UNCHANGED=1
check "hosting: sin versión nueva falla" '!0:no publicó una versión nueva' hosting

# ---------- build-hosting ----------
# OUT_DIR relativo a la raíz, como en el workflow: el script entra a frontend/ y debe resolverlo antes.
build_state() { reset_state; B="$WORK/build-$RANDOM"; mkdir -p "$B/frontend"; }
build() { (cd "$B" && env OUT_DIR=out bash "$CD/build-hosting.sh"); }
build_state
check "build-hosting: build, controles y SHA256SUMS en OUT_DIR" 0 build
assert "build-hosting: SHA256SUMS verificable como en deploy-hosting" bash -c "cd '$B/out' && sha256sum --strict -c --quiet SHA256SUMS"
assert "build-hosting: rutas dist/… en SHA256SUMS" grep -qE '^[0-9a-f]{64} [ *]dist/index.html$' "$B/out/SHA256SUMS"
assert "build-hosting: sin SHA256SUMS residual en frontend" test ! -e "$B/frontend/SHA256SUMS"
build_state; export FAKE_BUNDLE='const a="https://svc-abc123-rj.a.run.app/api";'
check "build-hosting: bundle con URL run.app rechazado" '!0:contiene la URL de un backend' build
assert "build-hosting: rechazado sin artefacto" test ! -e "$B/out/SHA256SUMS"
build_state; mkdir -p "$B/out/dist"
check "build-hosting: OUT_DIR con un build previo rechazado" '!0:ya contiene un build' build

# ---------- report ----------
reset_state
results='{"guard":{"result":"success","outputs":{}},"preflight":{"result":"success","outputs":{"prev-revision":"svc-old","prev-migrate-image":"m@sha256:1","prev-expirations-image":"a@sha256:2","prev-hosting-version":"sites/site/versions/v1"}},"publish":{"result":"success","outputs":{"api-image":"a@sha256:3"}},"migrate":{"result":"failure","outputs":{}},"deploy-api":{"result":"skipped","outputs":{}},"update-expirations":{"result":"skipped","outputs":{}},"deploy-hosting":{"result":"skipped","outputs":{}}}'
check "report: resumen con estado parcial" 0 env RESULTS="$results" MODE=deploy COMMIT_SHA="$SHA" EVIDENCE_DIR="$FAKE_STATE/ev" bash "$CD/report.sh"
assert "report: rollback del Job migrate (modificado antes de fallar)" grep -q "jobs update mj --region=r --image=m@sha256:1" "$GITHUB_STEP_SUMMARY"
assert "report: advierte la incompatibilidad con versiones previas a D4.2" grep -q "no reconoce Argon2id" "$GITHUB_STEP_SUMMARY"
assert "report: sin rollback de API (no se tocó)" not_grep "update-traffic" "$GITHUB_STEP_SUMMARY"
assert "report: evidencia JSON válida" jq -e '.etapas.migrate == "failure"' "$FAKE_STATE/ev/despliegue.json"

echo
echo "cd-scripts: $pass ok, $failed fallidos"
[ "$failed" = 0 ]
