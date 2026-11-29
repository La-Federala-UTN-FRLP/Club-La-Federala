#!/usr/bin/env bash
# shellcheck source-path=SCRIPTDIR
# Publica en Artifact Registry las imágenes que validó y exportó Docker CI (sin reconstruir) y resuelve
# sus digests. Entradas: IMAGES_DIR (runtime.tar, migrate.tar, SHA256SUMS), EXPECTED_RUNTIME_ID y
# EXPECTED_MIGRATE_ID (salidas de Docker CI, otro canal que el artefacto), COMMIT_SHA (40 hex).
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
require_env AR_REPO REGION IMAGES_DIR EXPECTED_RUNTIME_ID EXPECTED_MIGRATE_ID COMMIT_SHA RUN_ID
[[ "$COMMIT_SHA" =~ ^[0-9a-f]{40}$ ]] || fail "COMMIT_SHA inválido"
[[ "$RUN_ID" =~ ^[0-9]+$ ]] || fail "RUN_ID inválido"

(cd "$IMAGES_DIR" && sha256sum --strict -c SHA256SUMS) || fail "los archivos de imagen no coinciden con SHA256SUMS"

publish() { # nombre-local (runtime|migrate), repositorio (api|migrate), id esperado
  local local_name=$1 repo=$2 expected=$3 loaded id tag ref digest
  loaded=$(docker load -i "$IMAGES_DIR/$local_name.tar" | sed -n 's/^Loaded image: //p' | head -1)
  [ -n "$loaded" ] || fail "docker load no devolvió la imagen $local_name"
  id=$(docker image inspect "$loaded" --format '{{.Id}}')
  [ "$id" = "$expected" ] || fail "$local_name: el ID cargado ($id) no es el validado por Docker CI ($expected)"

  # Tags inmutables: el SHA completo del commit; si ya existe (otra ejecución del mismo commit), se usa
  # <sha>-<run_id> para no mover nunca un tag publicado. El despliegue usa siempre el digest.
  tag=$COMMIT_SHA
  if gcloud artifacts docker tags list "$AR_REPO/$repo" --format='value(tag)' | grep -qE "/$COMMIT_SHA\$"; then
    tag="$COMMIT_SHA-$RUN_ID"
  fi
  ref="$AR_REPO/$repo:$tag"
  docker tag "$loaded" "$ref" >&2
  docker push --quiet "$ref" >&2
  digest=$(docker image inspect "$ref" --format '{{range .RepoDigests}}{{println .}}{{end}}' | grep -F "$AR_REPO/$repo@sha256:" | head -1)
  is_digest_ref "$digest" || fail "$repo: digest publicado inválido ('$digest')"
  gcloud artifacts docker images describe "$digest" --format='value(image_summary.digest)' >/dev/null \
    || fail "$repo: el digest no existe en Artifact Registry"
  printf '%s %s' "$digest" "$tag"
}

# `read <<<"$(...)"` no propaga la falla de publish: se valida cada resultado antes de seguir.
read -r api api_tag <<<"$(publish runtime api "$EXPECTED_RUNTIME_ID")"
is_digest_ref "$api" || fail "no se publicó la imagen api; no se publica migrate"
read -r migrate migrate_tag <<<"$(publish migrate migrate "$EXPECTED_MIGRATE_ID")"
is_digest_ref "$migrate" || fail "no se publicó la imagen migrate"
output api-image "$api"
output migrate-image "$migrate"
summary "### Imágenes publicadas (commit \`$COMMIT_SHA\`)"
summary "- api: \`${api##*/}\` (tag \`$api_tag\`)"
summary "- migrate: \`${migrate##*/}\` (tag \`$migrate_tag\`)"
log "publicadas: $api | $migrate"
