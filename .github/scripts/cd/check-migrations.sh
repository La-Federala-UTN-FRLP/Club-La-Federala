#!/usr/bin/env bash
# shellcheck source-path=SCRIPTDIR
# Migraciones entre el commit desplegado y el que se va a desplegar: check-migrations.sh <base> <head>
# Falla si se modificó, borró o renombró una migración existente, o si una migración nueva contiene
# operaciones destructivas o incompatibles con el backend anterior (que sigue sirviendo hasta el cambio
# de revisión) y no figura en .github/cd/migraciones-aprobadas.txt. Un rollback de código no revierte el
# esquema: por eso estas migraciones requieren una estrategia aprobada antes de desplegarse.
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
base=${1:?commit base}
head=${2:?commit a desplegar}
dir=Backend/prisma/migrations
approved_file=.github/cd/migraciones-aprobadas.txt

changed=$(git diff --name-only --diff-filter=MDRT "$base" "$head" -- "$dir")
[ -z "$changed" ] || fail "se modificaron migraciones existentes (prohibido): $(tr '\n' ' ' <<<"$changed")"

added=$(git diff --name-only --diff-filter=A "$base" "$head" -- "$dir/*/migration.sql")
count=$(grep -c . <<<"$added" || true)
output new-migrations "$count"
if [ "$count" = 0 ]; then
  log "migraciones nuevas: ninguna"
  summary "- Migraciones nuevas: ninguna"
  exit 0
fi

# DROP de tabla/columna/esquema/tipo, TRUNCATE, DELETE, renombres, cambios de tipo y NOT NULL sobre columnas.
risky='DROP[[:space:]]+(TABLE|COLUMN|SCHEMA|TYPE)|TRUNCATE|DELETE[[:space:]]+FROM|RENAME[[:space:]]+(COLUMN|TO)|ALTER[[:space:]]+COLUMN[^;]*[[:space:]](TYPE|SET[[:space:]]+NOT[[:space:]]+NULL)'
blocked=()
summary "- Migraciones nuevas ($count):"
while IFS= read -r file; do
  name=$(basename "$(dirname "$file")")
  hits=$(git show "$head:$file" | grep -Eio "$risky" | sort -u | tr '\n' ',' || true)
  if [ -n "$hits" ]; then
    if [ -f "$approved_file" ] && grep -qxF "$name" <(sed 's/#.*//; s/[[:space:]]*$//' "$approved_file"); then
      summary "  - \`$name\`: contiene ${hits%,}; aprobada en $approved_file"
    else
      blocked+=("$name (${hits%,})")
      summary "  - \`$name\`: **contiene ${hits%,} sin aprobación**"
    fi
  else
    summary "  - \`$name\`: aditiva"
  fi
done <<<"$added"

[ "${#blocked[@]}" = 0 ] || fail "migraciones destructivas o incompatibles sin estrategia aprobada: ${blocked[*]}"
log "migraciones nuevas: $count, sin operaciones bloqueantes"
