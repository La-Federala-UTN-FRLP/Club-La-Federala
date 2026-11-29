#!/usr/bin/env bash
# Funciones comunes de los scripts del CD de staging. Documentación: docs/cloud/g5/despliegue-continuo.md
# Uso: source "$(dirname "$0")/lib.sh"
set -euo pipefail

log() { printf '%s\n' "$*"; }
# A stderr: dentro de una sustitución de comando ($(...)) el motivo no debe quedar capturado y perderse.
fail() { printf '::error::%s\n' "$*" >&2; exit 1; }

# Falla si falta alguna variable requerida (o está vacía).
require_env() {
  local name
  for name in "$@"; do
    [ -n "${!name:-}" ] || fail "falta la variable $name"
  done
}

# Agrega una línea al resumen de la ejecución (o a stdout fuera de Actions).
summary() { printf '%s\n' "$*" >> "${GITHUB_STEP_SUMMARY:-/dev/stdout}"; }

# Publica una salida del step: output nombre valor.
output() { printf '%s=%s\n' "$1" "$2" >> "${GITHUB_OUTPUT:-/dev/null}"; }

# Referencia de imagen por digest válida del registro del proyecto: <AR_REPO>/<nombre>@sha256:<64 hex>.
is_digest_ref() {
  [[ "$1" =~ ^${AR_REPO//./\\.}/(api|migrate)@sha256:[0-9a-f]{64}$ ]]
}

# Espera a que un comando tenga éxito: retry <intentos> <segundos> comando...
# CD_RETRY_WAIT reemplaza la espera (solo para los tests locales).
retry() {
  local tries=$1 wait=${CD_RETRY_WAIT:-$2} i
  shift 2
  for ((i = 1; i <= tries; i++)); do
    if "$@"; then return 0; fi
    [ "$i" -lt "$tries" ] && sleep "$wait"
  done
  return 1
}
