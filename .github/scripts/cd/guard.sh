#!/usr/bin/env bash
# shellcheck source-path=SCRIPTDIR
# Control de origen del CD: solo workflow_dispatch de este repositorio, sobre main y con este workflow.
# Repite del lado del workflow la condición de confianza de WIF, para fallar antes de cualquier build.
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
require_env REF REPO REPO_ID EVENT WORKFLOW_REF MODE SHA
expected_repo=La-Federala-UTN-FRLP/Club-La-Federala
[ "$EVENT" = workflow_dispatch ] || fail "evento no permitido: $EVENT"
[ "$REF" = refs/heads/main ] || fail "el CD solo se ejecuta desde main (ref: $REF)"
[ "$REPO" = "$expected_repo" ] || fail "repositorio no permitido: $REPO"
[ "$REPO_ID" = 967754173 ] || fail "ID de repositorio no permitido: $REPO_ID"
[ "$WORKFLOW_REF" = "$expected_repo/.github/workflows/staging-cd.yml@refs/heads/main" ] || fail "workflow no permitido: $WORKFLOW_REF"
[[ "$MODE" =~ ^(preflight|deploy)$ ]] || fail "modo no permitido: $MODE"
[[ "$SHA" =~ ^[0-9a-f]{40}$ ]] || fail "SHA inválido"
[ "$(git rev-parse HEAD)" = "$SHA" ] || fail "el checkout no es el commit del evento"
summary "### Origen"
summary "- \`$REF\` @ \`$SHA\` · modo **$MODE** · $EVENT"
log "origen permitido: $REF $SHA ($MODE)"
