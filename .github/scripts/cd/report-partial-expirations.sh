#!/usr/bin/env bash
# shellcheck source-path=SCRIPTDIR
# Resumen de solo lectura cuando la API ya quedó promovida y verificada, pero falló el Job de
# vencimientos. Distingue un fallo de actualización de un fallo de verificación posterior y, si no
# puede leer el Job, lo declara indeterminado. No revierte la API ni las migraciones, no ejecuta el
# Job y no modifica el Scheduler. El workflow permanece fallido: este script solo informa.
# shellcheck source=lib.sh
source "$(dirname "$0")/lib.sh"
require_env REGION SERVICE EXPIRATIONS_JOB API_IMAGE NEW_REVISION

unknown="no se pudo leer"
phase=${UPDATE_PHASE:-}
expected_cmd="node dist/jobs/runExpirations.js"

traffic=$unknown
if svc=$(gcloud run services describe "$SERVICE" --region="$REGION" --format=json 2>/dev/null); then
  parsed=$(jq -r '[.status.traffic[]? | select((.percent // 0) > 0) | "\(.revisionName) \(.percent) %"] | join(", ")' <<<"$svc" 2>/dev/null) || parsed=""
  [ -n "$parsed" ] && traffic=$parsed
fi

job_ok=0
image=$unknown
config_sa=$unknown
config_cmd=$unknown
config_retries=$unknown
config_timeout=$unknown
config_env=$unknown
image_check=$unknown
cmd_check=$unknown
config_summary=$unknown

if job_json=$(gcloud run jobs describe "$EXPIRATIONS_JOB" --region="$REGION" --format=json 2>/dev/null) \
  && spec=$(jq -c '.spec.template.spec.template.spec | {sa: .serviceAccountName, cmd: ((.containers[0].command // []) + (.containers[0].args // [])), env: [.containers[0].env[]?.name], retries: .maxRetries, timeout: .timeoutSeconds, image: .containers[0].image}' <<<"$job_json" 2>/dev/null) \
  && [ -n "$spec" ] && [ "$spec" != null ]; then
  job_ok=1
  image=$(jq -r '.image // empty' <<<"$spec")
  [ -n "$image" ] || image=$unknown
  config_sa=$(jq -r 'if .sa == null then empty else .sa end' <<<"$spec")
  [ -n "$config_sa" ] || config_sa=$unknown
  config_cmd=$(jq -r '.cmd | join(" ")' <<<"$spec")
  [ -n "$config_cmd" ] || config_cmd=$unknown
  config_retries=$(jq -r 'if .retries == null then empty else .retries end' <<<"$spec")
  [ -n "$config_retries" ] || config_retries=$unknown
  config_timeout=$(jq -r 'if .timeout == null then empty else .timeout end' <<<"$spec")
  [ -n "$config_timeout" ] || config_timeout=$unknown
  config_env=$(jq -r '.env | join(", ")' <<<"$spec")
  [ -n "$config_env" ] || config_env="(ninguna)"
  if [ "$image" = "$unknown" ]; then
    image_check=$unknown
  elif [ "$image" = "$API_IMAGE" ]; then
    image_check="coincide con el digest esperado"
  else
    image_check="no coincide con el digest esperado"
  fi
  if [ "$config_cmd" = "$unknown" ]; then
    cmd_check=$unknown
  elif [ "$config_cmd" = "$expected_cmd" ]; then
    cmd_check="comando esperado"
  else
    cmd_check="comando inesperado"
  fi
  config_summary="identidad \`$config_sa\`; comando \`$config_cmd\` ($cmd_check); reintentos \`$config_retries\`; timeout \`$config_timeout\` s; env \`$config_env\`"
fi

if [ "$job_ok" != 1 ]; then
  scenario=indeterminado
elif [ "$phase" = verify ]; then
  scenario=verificacion
elif [ "$phase" = update ]; then
  scenario=actualizacion
elif [ "$image" = "$API_IMAGE" ]; then
  scenario=verificacion
else
  scenario=actualizacion
fi

summary "### Despliegue parcial"
summary "- **API:** promovida y verificada. Revisión esperada \`$NEW_REVISION\`; tráfico actual: $traffic."
summary "- **Imagen esperada del Job \`$EXPIRATIONS_JOB\`:** \`$API_IMAGE\`."
summary "- **Imagen efectiva del Job:** \`$image\` ($image_check)."
summary "- **Configuración del Job:** $config_summary."
summary "- **No se revirtió** la API ni las migraciones. No se ejecutó el Job ni se modificó el Scheduler."

case "$scenario" in
  actualizacion)
    summary "- **Escenario:** falló la actualización del Job."
    if [ "$job_ok" = 1 ] && [ "$image" = "$API_IMAGE" ]; then
      summary "- **Estado observado:** el paso de actualización falló, pero la imagen efectiva ya coincide con la esperada. Verificar comando, identidad y límites antes de repetir el update."
      summary "- **Recuperar:** describir el Job y, si la configuración es la esperada, no hace falta otro update. Si no lo es, corregir comando e identidad y volver a verificar. No ejecutar el Job."
    else
      summary "- **Estado observado:** el Job no quedó actualizado al digest de la API, o la actualización no llegó a aplicarse."
      summary "- **Recuperar:** volver a ejecutar \`deploy\` con el mismo digest, o desde Cloud Shell \`gcloud run jobs update $EXPIRATIONS_JOB --region=$REGION --image=$API_IMAGE\` y verificar comando e identidad. No ejecutar el Job."
    fi
    ;;
  verificacion)
    summary "- **Escenario:** la actualización del Job se ejecutó y falló la verificación posterior."
    if [ "$job_ok" != 1 ]; then
      summary "- **Estado observado:** no se pudo determinar la imagen ni la configuración efectivas después del update."
      summary "- **Recuperar:** describir el Job antes de cualquier cambio. No asumir que la imagen anterior se conservó ni que la nueva quedó aplicada."
    elif [ "$image" = "$API_IMAGE" ] && [ "$cmd_check" = "comando esperado" ]; then
      summary "- **Estado observado:** la imagen efectiva coincide con la esperada. Revisar identidad, reintentos, timeout y variables: la verificación falló aunque el digest ya sea el de la API."
      summary "- **Recuperar:** no repetir a ciegas \`jobs update --image\`. Restaurar comando, identidad o límites si cambiaron, y volver a verificar con \`describe\`. No ejecutar el Job."
    elif [ "$image" = "$API_IMAGE" ]; then
      summary "- **Estado observado:** la imagen efectiva coincide, pero el comando u otra parte de la configuración no es la esperada."
      summary "- **Recuperar:** restaurar el comando \`node dist/jobs/runExpirations.js\` y la identidad del Job, y volver a verificar. Un nuevo update solo de imagen no corrige ese desvío. No ejecutar el Job."
    else
      summary "- **Estado observado:** el update se intentó, pero la imagen efectiva no coincide con el digest esperado."
      summary "- **Recuperar:** completar la actualización de la imagen y verificar comando, identidad y límites. No ejecutar el Job."
    fi
    ;;
  *)
    summary "- **Escenario:** no se pudo determinar el estado efectivo del Job."
    summary "- **Estado observado:** falló la lectura de \`$EXPIRATIONS_JOB\`. No se puede afirmar si conservó la imagen anterior o si el update llegó a aplicarse."
    summary "- **Recuperar:** describir el servicio y el Job antes de cualquier acción. Recién entonces decidir si hace falta actualizar la imagen o corregir la configuración. No ejecutar el Job ni modificar el Scheduler."
    ;;
esac

summary "- **Verificar:** \`gcloud run services describe $SERVICE --region=$REGION --format='value(status.traffic)'\` y \`gcloud run jobs describe $EXPIRATIONS_JOB --region=$REGION\`."
summary "- Ver infra/terraform/environments/prod/README.md, \"Despliegue parcial y recuperación\"."
log "despliegue parcial informado: $scenario"
