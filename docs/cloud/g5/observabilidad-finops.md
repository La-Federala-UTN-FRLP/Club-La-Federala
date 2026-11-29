# G5.3 — Observabilidad y FinOps de staging

Issues: #293 (Implementar observabilidad Cloud) y #294 (Validar estabilidad, seguridad y costos).
Proyecto `la-federala-staging-utn` (número 28822223940), región `southamerica-east1`.

Configuración e inventario verificados con Google Cloud CLI el 28/11/2026. Las definiciones de este documento se recuperaron con consultas de solo lectura el 28–29/11/2026.

## Objetivo y arquitectura

Detectar a tiempo indisponibilidad, errores del backend, fallos de los Jobs y desvíos de costo de staging, usando solo Google Cloud Observability (sin Grafana, Prometheus ni Terraform):

```text
Cloud Run (API + Jobs) ─┐
Cloud Scheduler ────────┼─> Cloud Logging / Cloud Monitoring ─> 5 políticas ─> canal email
Cloud SQL ──────────────┘            │                                         ▲
                                     └─> dashboard "Staging Overview"          │
Cloud Billing ─> presupuesto USD 50 (80 % / 100 % real, 100 % proyectado) ─────┘
```

## Recursos monitoreados

| Recurso | Nombre | Datos relevantes |
|---|---|---|
| Cloud Run service | `federala-staging-api` | Revisión `federala-staging-api-00002-rsq` (100 %), puerto 8080, máx. 1 instancia, concurrencia 10, timeout 60 s, 1 vCPU / 1 GiB, ingress `all` |
| Cloud Run Job | `federala-staging-expirations` | `node dist/jobs/runExpirations.js`, 1 tarea, 0 reintentos, timeout 600 s |
| Cloud Run Job | `federala-staging-migrate` | `prisma migrate deploy` (CMD de la imagen), 1 tarea, 0 reintentos, timeout 900 s |
| Cloud Scheduler | `federala-staging-expirations-daily` | Dispara el Job de vencimientos |
| Cloud SQL | `federala-staging-db` | PostgreSQL 17, Enterprise `db-g1-small`, zonal, 20 GB SSD sin crecimiento automático, backups habilitados, PITR no habilitado |

APIs habilitadas: `monitoring`, `logging`, `cloudtrace` y `telemetry.googleapis.com`. Habilitarlas no implica instrumentación OpenTelemetry (ver [Logs y tracing](#logs-y-tracing)).

## Dashboard

`La Federala - Staging Overview` (`projects/28822223940/dashboards/fb9239dc-f4a0-42c9-87b9-450a8ad433e9`). Definición: [`config/dashboard-staging-overview.json`](config/dashboard-staging-overview.json).

| Gráfico | Métrica | Agregación |
|---|---|---|
| HTTP requests by status class | `run.googleapis.com/request_count` | suma cada 5 min por `response_code_class` |
| Request latency p95 | `run.googleapis.com/request_latencies` | p95 cada 5 min |
| Container instances | `run.googleapis.com/container/instance_count` | media cada 5 min |
| Cloud SQL availability | `cloudsql.googleapis.com/database/up` | mínimo cada 1 min |
| Cloud SQL CPU | `cloudsql.googleapis.com/database/cpu/utilization` | media cada 5 min |
| Cloud SQL disk | `cloudsql.googleapis.com/database/disk/utilization` | media cada 5 min |
| Jobs completed executions | `run.googleapis.com/job/completed_execution_count` | suma por hora por `job_name` y `result` |

Existencia confirmada por CLI y consola. Falta la revisión visual de que cada gráfico muestre series.

## Políticas de alerta

Las cinco están habilitadas, combinan con `OR` y notifican al canal email `La Federala STG - Nico` (`18181916775177003514`, habilitado). Las definiciones reutilizables, sin IDs ni metadatos generados, están en [`config/alert-policies/`](config/alert-policies/). El canal queda como `NOTIFICATION_CHANNEL_ID`.

| Control | ID | Condición real | Ventana | Diagnóstico inicial |
|---|---|---|---|---|
| **A1** HTTP 5xx | 12111873448228522594 | `request_count` de `federala-staging-api` con `response_code_class="5xx"`, suma > 2 | alineación de 5 min, dispara en el primer punto | Logs Explorer: `resource.type="cloud_run_revision"` y `httpRequest.status>=500`. Ubicar la revisión y la ruta, y cruzar con la línea `Error no manejado:` del handler (`safeErrorForLog`) en el mismo minuto. Revisar despliegues recientes y A4. |
| **A2** Job fallido | 3966678615995254980 | `job/completed_execution_count` de `expirations` o `migrate` con `result="failed"`, suma > 0 | 5 min | `gcloud run jobs executions list --job=<job>`. Logs de la ejecución (`resource.type="cloud_run_job"`): `[runExpirations] Error…` o salida de Prisma. Si es `migrate`, no reintentar sin revisar la migración. |
| **A3** Scheduler | 1897089916670366427 | Log `AttemptFinished` de `federala-staging-expirations-daily` con `severity>=ERROR` | por evento; notificaciones cada ≥ 5 min; cierre automático a las 24 h | Revisar el `jsonPayload` (status HTTP del intento): permisos del service account invocador o Job inexistente. Comprobar luego si hubo ejecución del Job (A2). |
| **A4** Cloud SQL indisponible | 13789145616853455911 | `database/up` (mínimo por minuto) < 1, **también si faltan datos** | 10 min | Estado de la instancia (`gcloud sql instances describe`), operaciones y mantenimiento recientes. Si coincide con A1, el backend no conecta a la base. |
| **A5** Disco Cloud SQL | 18422065296135572199 | `disk/utilization` (media por minuto) > 0,8; sin alerta por datos faltantes | 15 min | El disco es de 20 GB sin crecimiento automático. Revisar tablas grandes, logs y temporales. Ampliar el disco es un cambio de infraestructura que requiere autorización. |

A1 dispara con **3 o más** 5xx en la ventana de 5 minutos (`> 2`).

## Presupuesto

Definición: [`config/budget-staging.json`](config/budget-staging.json), con proyecto y canal como placeholders.

- `La Federala - Staging - Budget`: USD 50 por mes calendario, solo para el proyecto de staging. Mide el costo sin créditos (`EXCLUDE_ALL_CREDITS`).
- Umbrales: 80 % (USD 40) real, 100 % (USD 50) real y 100 % proyectado. Notifica al canal de Monitoring y a los destinatarios por defecto de facturación.
- **No es un límite**: alcanzar el umbral no detiene servicios.
- Antecedente: el setup inicial documentó USD 30 con umbrales de 50/80/100 % ([Setup inicial](../Setup%20inicial%20de%20Google%20Cloud%20%E2%80%94%20La%20Federala.md)). El valor vigente verificado es el de esta sección.

### Costos: estimación y consumo real

- **Consumo real:** no se puede leer por CLI sin exportación de facturación a BigQuery. Se consulta en la consola de Billing (informes del proyecto). Este documento no registra un monto real.
- **Estimación:** el costo fijo principal es Cloud SQL (`db-g1-small` zonal, 20 GB SSD, activa siempre). Cloud Run (máx. 1 instancia, sin mínimo), los Jobs (1 por día más migraciones), Scheduler, Logging y Monitoring, con el volumen observado (unas 600 entradas de log de Cloud Run por semana), deberían ser marginales frente a Cloud SQL. No se publican precios unitarios: la estimación en USD se hace con la calculadora oficial de Google Cloud y estos datos, y se contrasta con los informes de Billing (#294).

## Logs y tracing

Revisión del código del backend (`d810f45`):

| Mecanismo | Estado |
|---|---|
| Logger HTTP (`src/middlewares/logger.middleware.ts`) | Una línea de texto por respuesta: método, **plantilla** de la ruta, status y duración. Sin query string, sin parámetros de path ni paths desconocidos (`<unmatched>`). Tests en `tests/unit/middlewares/logger.middleware.test.ts`. |
| Errores (`error.middleware.ts`, `utils/safeErrorLog.ts`) | `safeErrorForLog` redacta JWT (`eyJ…`), `Bearer`, credenciales en URLs y firmas de URLs de GCS; filtra metadata de Prisma; respuestas sin detalles internos. Tests en `tests/unit/security/safe-logging.test.ts`, `f5.error-detail.test.ts` y `error.middleware.test.ts`. |
| Jobs (`src/jobs/runExpirations.ts`) | Líneas `[runExpirations] …` con conteos, errores por `safeErrorForLog` y `exitCode` 0/1, que alimenta `result` de A2. |
| Resumen IA (`reporteResumen.service.ts`) | Ya emitía JSON estructurado con `severity` (sin request ID). |
| `/health` | Liveness sin dependencias (`200 {"status":"ok"}`, `no-store`). No hay uptime check de Monitoring sobre `/health`. El servicio usa la startup probe TCP por defecto (puerto 8080) y no define liveness probe. |
| Request ID | En la revisión `00002-rsq` no existía (0 de 115 líneas stdout en 7 días con `trace`). **Desplegado desde el 29/11/2026 en `federala-staging-api-00005-ney`** con PR #384 (ver [Logging estructurado](#logging-estructurado)). |
| Tracing | **Sin OpenTelemetry ni dependencias de tracing en la app.** Cloud Run envía trazas muestreadas de la plataforma a Cloud Trace (1 en 7 días con el tráfico actual), y su log de requests (`run.googleapis.com/requests`) incluye `trace`, status, latencia, `requestUrl` y `remoteIp`. Es tracing nativo de la plataforma, no instrumentación de la aplicación. |

Tests ejecutados el 29/11/2026: logger, safe-logging, error middleware, F5 y `runExpirations`, 5 suites con 40 tests aprobados.

**Logs reales (lectura de los últimos 7 días):** sobre 591 entradas de Cloud Run (218 del servicio y 373 de los Jobs), **0 coincidencias** de JWT (`eyJ….….`), `Bearer <token>`, `password` y `X-Goog-Signature`. La búsqueda se validó con controles positivos sobre las mismas entradas: "Server is running on port" 10, "GET /health" 3 y "Script ejecutado exitosamente" 9 (una por cada ejecución exitosa). Los requests con query string solo traían `includeDeleted` y `loteId`. No hubo respuestas 5xx (status observados: 200, 201, 204, 400, 401, 403, 404).

### Brechas frente a #293

1. **Logs estructurados con request ID.** Implementados y desplegados (sección siguiente), con validación operativa básica. Falta confirmar la correlación exacta con Cloud Trace.
2. **Tracing OpenTelemetry "según rúbrica".** La rúbrica no está en el repositorio, así que su exigencia exacta no se puede verificar. La arquitectura prevé OpenTelemetry de forma "progresiva". Hoy solo existe el tracing nativo. Instrumentar con `@opentelemetry/sdk-node` y el exporter de Cloud Trace agrega dependencias y configuración; queda propuesto, sin implementar, hasta confirmar la exigencia.
3. **Health monitoring.** Falta un uptime check sobre `/health`. Depende del contrato de acceso público de G4 (C1/C3); con el servicio privado requiere autenticación del uptime check.

## Logging estructurado

Estado: **desplegado** en `federala-staging-api-00005-ney` (commit `0228d6a`, CD [46274101516](https://github.com/La-Federala-UTN-FRLP/Club-La-Federala/actions/runs/46274101516), 29/11/2026), con `GOOGLE_CLOUD_PROJECT=la-federala-staging-utn` configurada. La validación operativa está en [Validación remota](#validación-remota-29112026).

### Implementación

- `src/utils/structuredLog.ts`: funciones puras sin dependencias nuevas. `writeLog` escribe una línea JSON por evento (`ERROR` a stderr, `WARNING` y `INFO` a stdout), convierte `bigint` a texto y, si la entrada no se puede serializar, escribe una mínima sin su contenido. `traceFieldsFrom` valida los headers de traza.
- `src/middlewares/logger.middleware.ts`: el logger HTTP genera el request ID, lo guarda en `res.locals` y lo devuelve en `X-Request-Id`. Emite el JSON al terminar la respuesta.
- `src/middlewares/error.middleware.ts` y `src/controllers/file.controller.ts`: los logs de errores inesperados (500), del conflicto de clave foránea y de los 500 de Files reutilizan el `requestId` y la traza de la request. El error sigue pasando por `safeErrorForLog`.

### Contrato del request ID

- UUID v4 con `crypto.randomUUID()`, uno por request, generado por la app. **No se acepta** un `X-Request-Id` del cliente, para evitar valores arbitrarios en los logs.
- Se devuelve en el header `X-Request-Id`, para que un usuario o el frontend pueda reportarlo y buscarlo.
- Se asigna también en `NODE_ENV=test`, donde el log HTTP está deshabilitado.
- Los preflight `OPTIONS` que resuelve `cors()` antes del logger no llevan request ID.
- Otros logs de texto existentes (`[AUTH]`, `[RATE_LIMIT]`, servicios de Files, Jobs, arranque) no cambian y no llevan request ID.

### Correlación con Cloud Trace

- Si llega `traceparent` W3C válido (versión `00`, IDs en hex minúscula y distintos de cero) o, en su defecto, `X-Cloud-Trace-Context` válido (`TRACE_ID/SPAN_ID;o=0|1`), el log agrega estos campos. Con `X-Cloud-Trace-Context`, el span decimal se convierte a 16 hex.
  - `logging.googleapis.com/trace = projects/<GOOGLE_CLOUD_PROJECT>/traces/<TRACE_ID>`
  - `logging.googleapis.com/spanId`
  - `logging.googleapis.com/trace_sampled`
- Un header inválido, repetido o un proyecto con formato inválido omiten la correlación. Nunca se copia el valor recibido.
- El ID de proyecto sale de la variable **`GOOGLE_CLOUD_PROJECT`**, que el CD configuró en `federala-staging-api` (verificado en `00005-ney`). Sin ella el log funciona igual, con request ID y sin correlación. El código no tiene el proyecto hardcodeado.
- Esto correlaciona los logs de la app con la **traza nativa de Cloud Run**. **No es instrumentación OpenTelemetry**: la app no crea spans propios.
- Fuente del contrato: el formato de los campos especiales de Cloud Logging y de los headers de traza. Las páginas oficiales (`cloud.google.com/run/docs/logging` y `cloud.google.com/trace/docs/trace-log-integration`) no pudieron consultarse desde la sesión de trabajo por permisos de red. Conviene contrastarlas en la verificación de G5.4.

### Ejemplos sintéticos

Generados con el código de la rama, con proyecto y traza ficticios:

```json
{"severity":"INFO","message":"GET /api/lotes/:id 200 4ms","requestId":"3f2b8c1e-5d4a-4b6e-9f0a-1c2d3e4f5a6b","http":{"method":"GET","route":"/api/lotes/:id","status":200,"durationMs":4},"logging.googleapis.com/trace":"projects/mi-proyecto/traces/4bf92f3577b34da6a3ce929d0e0e4736","logging.googleapis.com/spanId":"00f067aa0ba902b7","logging.googleapis.com/trace_sampled":true,"time":"2026-11-29T03:20:00.000Z"}
{"severity":"ERROR","message":"Error no manejado","requestId":"9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d","error":{"name":"Error","message":"connect ECONNREFUSED postgres://***:***@10.0.0.5:5432/db","stack":"    at … (frames abreviados)"},"time":"2026-11-29T03:20:00.000Z"}
{"severity":"ERROR","message":"GET /api/reportes/inventario 500 1ms","requestId":"9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d","http":{"method":"GET","route":"/api/reportes/inventario","status":500,"durationMs":1},"time":"2026-11-29T03:20:00.000Z"}
```

- El primer request llegó como `/api/lotes/123?q=20123456783`: el log solo registra la plantilla.
- El error y su log HTTP comparten `requestId`.
- `safeErrorForLog` redacta las credenciales de la URL. Un mensaje de error puede seguir mencionando el host de un servicio interno, como hacía el formato anterior: es la IP del servicio, no la del cliente.
- No se usa el campo especial `httpRequest`: el log de requests de la plataforma ya lo tiene, y repetirlo en la app duplicaría la entrada de request en Logs Explorer. Los datos HTTP van en `http`.

### Consultas de Logs Explorer (después del despliegue)

```text
# Todo lo de una request (log HTTP + error), por el X-Request-Id que recibió el cliente
resource.type="cloud_run_revision" AND resource.labels.service_name="federala-staging-api" AND jsonPayload.requestId="<REQUEST_ID>"

# Errores de la app
resource.type="cloud_run_revision" AND resource.labels.service_name="federala-staging-api" AND severity>=ERROR

# Respuestas 5xx según el log de la app
resource.type="cloud_run_revision" AND jsonPayload.http.status>=500

# Log de requests de la plataforma y logs de la app de una misma traza (requiere GOOGLE_CLOUD_PROJECT)
trace="projects/la-federala-staging-utn/traces/<TRACE_ID>"
```

### Pruebas locales (29/11/2026)

- `tests/unit/middlewares/logger.middleware.test.ts` cubre:
  - JSON válido con todos los campos;
  - UUID generado y devuelto en `X-Request-Id`;
  - IDs distintos por request y rechazo del ID del cliente;
  - severidad por status (200 → INFO, 404 → WARNING, 503 → ERROR);
  - sanitización: query string, parámetros, `Authorization`/JWT, cookies, cuerpo con contraseña, `X-Forwarded-For` e IP;
  - ruta protegida con 401;
  - traza válida, inválida y sin proyecto;
  - mismo `requestId` y traza entre el log HTTP y el del handler de errores en un 500;
  - logger deshabilitado y app en `NODE_ENV=test`.
- `tests/unit/utils/structuredLog.test.ts` cubre `traceparent` y `X-Cloud-Trace-Context` válidos y 12 variantes inválidas, proyecto ausente o inválido, serialización (`bigint`, circular), stream por severidad y `requestLogFields`.
- Se actualizaron `error.middleware.test.ts` y `f5.error-detail.test.ts`, que verificaban el formato anterior, sin aflojar sus aserciones.
- Typecheck OK; `npm test`: 116 suites y 4214 tests; build OK. El resto del pipeline (frontend, Docker, integración) no se ve afectado por el cambio y conserva la evidencia del CI de #373.

### Validación remota (29/11/2026)

| Paso | Estado |
|---|---|
| `GOOGLE_CLOUD_PROJECT` configurada en el servicio | **Hecho:** la configuró el CD en `00005-ney` |
| Registro como `jsonPayload` con `severity` | **Hecho (básico):** Cloud Logging devolvió cuatro registros estructurados con `requestId` y severidades INFO y WARNING |
| `requestId` igual al header `X-Request-Id` | **No verificado.** Request IDs observados en las respuestas: `/health` 200 → `d2d64ac3-8445-48ae-9548-0bf5bebaba44`; `/api/lotes` 401 → `0d783e0e-1569-464c-8bc6-430ac01b7fde`. El script de PowerShell agrupó los cuatro registros en un array y mostró un contador exterior de uno, así que no se comprobó la coincidencia exacta de esos dos IDs con los registros |
| Campo `trace` del log de la app igual al del log de requests | **Pendiente:** no se comprobó la correlación efectiva con Cloud Trace |
| Escaneo de JWT, `Bearer`, contraseñas y firmas sobre los logs nuevos | **Pendiente** |
| Diagnóstico de un error controlado siguiendo el `requestId` | **Pendiente** (ver [Pruebas pendientes](#pruebas-pendientes)) |

**G5.3: implementación y validación operativa básica completadas; aceptación integral pendiente.**

### Riesgo de datos en logs de la plataforma

El log de requests de Cloud Run guarda la URL completa (con query string) y la IP del cliente. El filtrado del logger de la app no lo alcanza. Hoy los parámetros observados no contienen PII, pero un filtro futuro (`?q=`, búsquedas por nombre o documento) la dejaría en Cloud Logging. Opciones: evitar PII en query strings (usar POST o body), o una exclusión o redacción en Logging. Queda para G4 y #294.

## Evidencia de validación existente

- Auditoría de configuración: 116/116 comprobaciones (28/11/2026). No se repitió.
- Telemetría real de cinco fuentes: Cloud SQL `up = 1`, disco ≈ 0,84 %, ejecuciones exitosas de los Jobs (7 días: 9 `expirations` y 2 `migrate`, todas `succeeded`) e invocaciones correctas de Scheduler.
- Notificación: política temporal con log `NOTICE`, correo recibido y política eliminada (`9336670150343894983`). Valida el canal, **no** el disparo de las cinco políticas.
- Inventario posterior: cinco políticas permanentes habilitadas y ninguna temporal (confirmado de nuevo el 28/11/2026).

## Pruebas pendientes

| Prueba | Método más simple y seguro | Dependencia |
|---|---|---|
| Valor `result` de un Job fallido (y, opcionalmente, una alerta equivalente a A2) | Job **temporal e independiente** que termina con exit 1 (ver [Prueba aislada de Job](#prueba-aislada-de-job)). No se ejecutan los Jobs reales. | Autorización de los recursos temporales y su limpieza. |
| Error controlado detectado y diagnosticado | Sin forzar 5xx en el backend: política **temporal** copia de A1 con `response_code_class="4xx"`. Enviar 3 requests sin token a una ruta protegida (`401`), recibir el correo, diagnosticar con el log de requests y el log JSON de la app (por `requestId` o `trace`) y **eliminar la política temporal**. Valida el camino métrica → alerta → correo → diagnóstico de A1 sin errores del servidor. | Despliegue del logger (G5.4) y autorización de la política temporal. |
| Ausencia de JWT y datos sensibles en logs | Hecha sobre los logs de 7 días (ver arriba). Repetir las mismas consultas después del tráfico autenticado de la QA de G4. | QA funcional de G4. |
| Tracing según el alcance académico | Confirmar la exigencia de la rúbrica. Si alcanza el tracing nativo: mostrar una traza en Cloud Trace junto a su log de requests. Si exige OpenTelemetry: instrumentación mínima (brecha 2) y una traza con spans de la app. | Rúbrica y, si aplica, despliegue. |
| Uptime check de `/health` | Uptime check HTTPS sobre `/health` con alerta, o liveness probe HTTP en `/health` (#294). | Contrato de acceso de G4. |
| Dashboard | Revisar en la consola que los 7 gráficos muestran series. | Ninguna. |

No se recomienda probar A3, A4 ni A5 provocando fallos: detener Cloud SQL o llenar el disco no es aceptable, y el mecanismo de notificación ya está validado. Sus filtros y umbrales quedan revisados en este documento.

### Prueba aislada de Job

Objetivo: confirmar el valor exacto de `result` para una ejecución fallida de `run.googleapis.com/job/completed_execution_count`. En 7 días solo se observó `succeeded` y la documentación oficial no pudo consultarse. **No modifica ni ejecuta los Jobs reales.** No está ejecutado: lo hace la persona responsable, con autorización.

Diseño:

- Imagen: la imagen `api` del propio proyecto, que ya está en Artifact Registry, ejecutando solo `node -e "process.exit(1)"`. No corre código de la app ni necesita configuración. Alternativa: una imagen pública oficial que termine con error.
- Cuenta de servicio dedicada **sin roles**: la imagen la descarga el agente de servicio de Cloud Run, no la cuenta de ejecución. Sin secretos, sin variables, sin conexión a Cloud SQL.
- 1 tarea, 0 reintentos, timeout de 60 s, sin Scheduler.

```bash
P=la-federala-staging-utn; R=southamerica-east1
IMAGE=$(gcloud run services describe federala-staging-api --project=$P --region=$R --format='value(spec.template.spec.containers[0].image)')
gcloud iam service-accounts create alerttest-noperm --project=$P --display-name="Prueba de Job fallido (sin roles)"
gcloud run jobs create federala-alerttest-fail --project=$P --region=$R --image="$IMAGE" \
  --command=node --args="-e,process.exit(1)" --tasks=1 --max-retries=0 --task-timeout=60s \
  --service-account="alerttest-noperm@$P.iam.gserviceaccount.com"
gcloud run jobs execute federala-alerttest-fail --project=$P --region=$R --wait   # debe terminar con error
gcloud run jobs executions list --job=federala-alerttest-fail --project=$P --region=$R
```

Consultar la métrica unos minutos después (la métrica llega con demora). En Metrics Explorer se filtra `run.googleapis.com/job/completed_execution_count` con `job_name = federala-alerttest-fail`, agrupado por `result`. Por API:

```bash
curl -s -H "Authorization: Bearer $(gcloud auth print-access-token)" \
  "https://monitoring.googleapis.com/v3/projects/$P/timeSeries?filter=metric.type%3D%22run.googleapis.com%2Fjob%2Fcompleted_execution_count%22%20AND%20resource.labels.job_name%3D%22federala-alerttest-fail%22&interval.startTime=$(date -u -d '-1 hour' +%FT%TZ)&interval.endTime=$(date -u +%FT%TZ)" \
  | grep -o '"result": *"[a-z]*"'
```

Si `result` es `failed`, A2 es correcta tal como está. Si es otro valor, hay que ajustar el filtro de A2.

Opcional, para probar el mecanismo de alerta con un Job: crear una política **temporal** a partir de [`config/alert-policies/a2-cloud-run-job-failure.json`](config/alert-policies/a2-cloud-run-job-failure.json), con `displayName` "TEMP …", `job_name = "federala-alerttest-fail"` y el ID real del canal. Crearla con `gcloud monitoring policies create --policy-from-file` **antes** de ejecutar el Job, esperar el correo y borrarla. Eso valida una política equivalente, **no** el disparo de A2 permanente.

Limpieza (obligatoria):

```bash
gcloud run jobs delete federala-alerttest-fail --project=$P --region=$R --quiet
gcloud iam service-accounts delete "alerttest-noperm@$P.iam.gserviceaccount.com" --project=$P --quiet
gcloud monitoring policies delete <ID_POLITICA_TEMPORAL> --project=$P --quiet   # si se creó
gcloud monitoring policies list --project=$P --format="value(displayName,enabled)"  # deben quedar las 5 permanentes
```

## Pendientes por etapa

| Etapa | Pendiente |
|---|---|
| **G5.4** | Hecho: logger desplegado con `GOOGLE_CLOUD_PROJECT` y registros estructurados con `requestId` observados. **Pendiente:** coincidencia exacta de request IDs con `X-Request-Id`, correlación con Cloud Trace, escaneo de datos sensibles posterior al despliegue, prueba aislada de Job fallido, diagnóstico de un error controlado y revisión visual de las series del dashboard. El canal de notificaciones está probado, pero eso no demuestra el disparo individual de las cinco políticas. |
| **G4** | Uptime check de `/health` compatible con el modelo de acceso; validación de seguridad, CORS y rate limiting; decidir el tratamiento de query strings con PII en el log de la plataforma. |
| **G5.4 / G4** | Evaluar startup y liveness probes según los contratos reales (hoy, startup TCP por defecto y sin liveness). |
| **G6** | Comprobación final contra los requisitos académicos (incluida la exigencia de OpenTelemetry de la rúbrica) y consolidación de evidencias. |

## Reproducir la configuración

Los JSON de `config/` sirven con `gcloud monitoring policies create --policy-from-file`, `gcloud monitoring dashboards create --config-from-file` y la API de Billing Budgets (`billingbudgets.googleapis.com`) para el presupuesto. Antes de usarlos hay que reemplazar `NOTIFICATION_CHANNEL_ID` y `PROJECT_NUMBER`. Los filtros apuntan a los recursos de staging.
