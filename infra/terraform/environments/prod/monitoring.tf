# Observabilidad nativa de producción (T11): canal email, dashboard y alertas.
#
# Solo métricas de sistema de Google Cloud (sin costo de ingesta) y un log de plataforma
# (Cloud Scheduler) que ya se ingiere. No se crean métricas personalizadas ni sinks.
# Las alertas de la API, el Job de vencimientos y el Scheduler usan local.create_api
# (run.tf): mientras esos recursos no existan, sus políticas no se crean.
# Umbrales, decisiones y prueba de notificaciones: README.md, sección "Cloud Monitoring".

locals {
  # Nombres fijos de run.tf. Se repiten como literales porque esos recursos pueden no
  # existir todavía (count = 0) y el dashboard los necesita igual.
  mon_api_service     = "federala-prod-api"
  mon_expirations_job = "federala-prod-expirations"
  mon_migrate_job     = "federala-prod-migrate"
  mon_scheduler_job   = "federala-prod-expirations-daily"

  # Ruta del health check para el uptime check. GET /health es liveness público del backend
  # (Backend/src/app.ts) y el responsable confirmó HTTP 200 contra la API productiva.
  # Vacía: no se crea el chequeo ni su política.
  api_health_path = "/health"
  create_uptime   = local.create_api && local.api_health_path != ""

  # 80 % del límite de crecimiento automático del disco, en bytes. Cloud SQL informa la
  # capacidad (disk/quota) en GiB binarios.
  sql_disk_limit_alert_bytes = floor(google_sql_database_instance.main.settings[0].disk_autoresize_limit * 0.8 * pow(1024, 3))

  mon_filter_run  = "resource.type = \"cloud_run_revision\" AND resource.labels.location = \"${var.region}\" AND resource.labels.service_name = \"${local.mon_api_service}\""
  mon_filter_sql  = "resource.type = \"cloudsql_database\" AND resource.labels.database_id = \"${var.project_id}:${google_sql_database_instance.main.name}\""
  mon_filter_jobs = "resource.type = \"cloud_run_job\" AND resource.labels.location = \"${var.region}\" AND resource.labels.job_name = one_of(\"${local.mon_expirations_job}\", \"${local.mon_migrate_job}\")"

  notification_channels = google_monitoring_notification_channel.email[*].id

  # Alertas por umbral de una sola condición. enabled = false: la política no se crea.
  # threshold y unidades según la métrica: utilizaciones en fracción (0-1), latencia en ms.
  metric_alerts = {
    sql-cpu = {
      enabled   = true
      name      = "Cloud SQL - CPU"
      condition = "CPU mayor a 80 % durante 10 minutos"
      filter    = "${local.mon_filter_sql} AND metric.type = \"cloudsql.googleapis.com/database/cpu/utilization\""
      period    = "60s"
      aligner   = "ALIGN_MEAN"
      reducer   = null
      group_by  = []
      threshold = 0.8
      duration  = "600s"
      severity  = "WARNING"
      docs      = "CPU de federala-prod-db sostenida sobre 80 %. db-g1-small es de núcleo compartido: revisar consultas lentas (Query Insights), carga de la API y del Job de vencimientos antes de evaluar un cambio de tier, que requiere autorización."
    }
    sql-connections = {
      enabled   = true
      name      = "Cloud SQL - Conexiones"
      condition = "35 o más conexiones durante 5 minutos"
      filter    = "${local.mon_filter_sql} AND metric.type = \"cloudsql.googleapis.com/database/postgresql/num_backends\""
      period    = "60s"
      aligner   = "ALIGN_MEAN"
      reducer   = "REDUCE_SUM"
      group_by  = ["resource.label.database_id"]
      threshold = 34.5
      duration  = "300s"
      severity  = "WARNING"
      docs      = "Total de conexiones de la instancia (suma de todas las bases) en 35 o más, con max_connections 50 y límite 30 para federala_app. Revisar revisiones de Cloud Run activas, ejecuciones del Job de vencimientos y conexiones administrativas abiertas."
    }
    sql-disk = {
      enabled   = true
      name      = "Cloud SQL - Disco"
      condition = "Utilización del disco mayor a 80 % durante 10 minutos"
      filter    = "${local.mon_filter_sql} AND metric.type = \"cloudsql.googleapis.com/database/disk/utilization\""
      period    = "60s"
      aligner   = "ALIGN_MEAN"
      reducer   = null
      group_by  = []
      threshold = 0.8
      duration  = "600s"
      severity  = "WARNING"
      docs      = "Uso del disco sobre 80 % del tamaño aprovisionado actual. El crecimiento automático puede ampliarlo; revisar la tendencia, tablas, índices y archivos temporales. No borrar datos sin evaluación previa."
    }
    sql-disk-limit = {
      enabled   = true
      name      = "Cloud SQL - Disco cerca del límite de crecimiento"
      condition = "Bytes usados mayores a 80 % del límite de crecimiento automático durante 10 minutos"
      filter    = "${local.mon_filter_sql} AND metric.type = \"cloudsql.googleapis.com/database/disk/bytes_used\""
      period    = "60s"
      aligner   = "ALIGN_MEAN"
      reducer   = null
      group_by  = []
      threshold = local.sql_disk_limit_alert_bytes
      duration  = "600s"
      severity  = "ERROR"
      docs      = "El disco usado supera el 80 % del límite de crecimiento automático (disk_autoresize_limit). Al llegar al límite el disco deja de crecer. Ampliar el límite es un cambio de Terraform con costo y requiere autorización."
    }
    api-5xx = {
      enabled   = local.create_api
      name      = "Cloud Run - HTTP 5xx"
      condition = "Más de 5 respuestas 5xx en 5 minutos"
      filter    = "${local.mon_filter_run} AND metric.type = \"run.googleapis.com/request_count\" AND metric.labels.response_code_class = \"5xx\""
      period    = "300s"
      aligner   = "ALIGN_SUM"
      reducer   = "REDUCE_SUM"
      group_by  = ["resource.label.service_name"]
      threshold = 5
      duration  = "0s"
      severity  = "ERROR"
      docs      = "Más de 5 respuestas 5xx de federala-prod-api en 5 minutos. Revisar Cloud Logging del servicio, la revisión activa, la conectividad con Cloud SQL y los despliegues recientes. El rollback de tráfico está en production-cd.yml."
    }
    api-latency = {
      enabled   = local.create_api
      name      = "Cloud Run - Latencia p95"
      condition = "Latencia p95 mayor a 2 s durante 10 minutos"
      filter    = "${local.mon_filter_run} AND metric.type = \"run.googleapis.com/request_latencies\""
      period    = "300s"
      aligner   = "ALIGN_DELTA"
      reducer   = "REDUCE_PERCENTILE_95"
      group_by  = ["resource.label.service_name"]
      threshold = 2000
      duration  = "600s"
      severity  = "WARNING"
      docs      = "p95 de latencia de federala-prod-api sobre 2 s, en ventanas de 5 minutos, durante 10 minutos. Con mínimo 0 instancias, los arranques en frío cuentan. Revisar consultas lentas, CPU de Cloud SQL y conexiones."
    }
    api-memory = {
      enabled   = local.create_api
      name      = "Cloud Run - Memoria"
      condition = "Memoria mayor a 85 % durante 5 minutos"
      filter    = "${local.mon_filter_run} AND metric.type = \"run.googleapis.com/container/memory/utilizations\""
      period    = "60s"
      aligner   = "ALIGN_PERCENTILE_99"
      reducer   = "REDUCE_MAX"
      group_by  = ["resource.label.service_name"]
      threshold = 0.85
      duration  = "300s"
      severity  = "WARNING"
      docs      = "Uso de memoria de las instancias de federala-prod-api sobre 85 % de 1 GiB durante 5 minutos. Riesgo de reinicio por OOM. Revisar fugas, reportes o exportaciones grandes y la revisión desplegada."
    }
    job-expirations = {
      enabled   = local.create_api
      name      = "Cloud Run - Job de vencimientos fallido"
      condition = "Al menos una ejecución fallida"
      filter    = "resource.type = \"cloud_run_job\" AND resource.labels.location = \"${var.region}\" AND resource.labels.job_name = \"${local.mon_expirations_job}\" AND metric.type = \"run.googleapis.com/job/completed_execution_count\" AND metric.labels.result = \"failed\""
      period    = "300s"
      aligner   = "ALIGN_SUM"
      reducer   = null
      group_by  = []
      threshold = 0
      duration  = "0s"
      severity  = "ERROR"
      docs      = "Falló una ejecución de federala-prod-expirations. Revisar los logs de la ejecución, la imagen y la conectividad con Cloud SQL. Evaluar el estado de los datos antes de reejecutar."
    }
  }
}

resource "google_monitoring_notification_channel" "email" {
  count = var.alert_email != "" ? 1 : 0

  project      = var.project_id
  display_name = "Federala Prod - Alertas por email"
  type         = "email"
  labels = {
    email_address = var.alert_email
  }
  user_labels = local.labels

  depends_on = [google_project_service.apis]
}

resource "google_monitoring_alert_policy" "metric" {
  for_each = { for key, alert in local.metric_alerts : key => alert if alert.enabled }

  project               = var.project_id
  display_name          = "Federala Prod - ${each.value.name}"
  combiner              = "OR"
  severity              = each.value.severity
  notification_channels = local.notification_channels
  user_labels           = merge(local.labels, { alert = each.key })

  conditions {
    display_name = each.value.condition

    # Sin evaluation_missing_data: la falta de datos (sin tráfico o sin ejecuciones) no abre
    # incidentes. Un incidente ya abierto no necesariamente se cierra en cuanto dejan de llegar
    # datos: ver README.md, "Ausencia de datos".
    # Los umbrales se comparan con los valores ya alineados (aligner y período) y reducidos.
    condition_threshold {
      filter          = each.value.filter
      comparison      = "COMPARISON_GT"
      threshold_value = each.value.threshold
      duration        = each.value.duration

      aggregations {
        alignment_period     = each.value.period
        per_series_aligner   = each.value.aligner
        cross_series_reducer = each.value.reducer
        group_by_fields      = each.value.group_by
      }

      trigger {
        count = 1
      }
    }
  }

  documentation {
    content   = "${each.value.docs}\n\nEntorno: producción (cclf-produccion)."
    mime_type = "text/markdown"
  }

  depends_on = [google_project_service.apis]
}

# Intento fallido del Scheduler: condición sobre el log AttemptFinished de la plataforma,
# igual que staging. No crea una métrica basada en logs.
resource "google_monitoring_alert_policy" "scheduler_attempt" {
  count = local.create_api ? 1 : 0

  project               = var.project_id
  display_name          = "Federala Prod - Cloud Scheduler - Intento fallido"
  combiner              = "OR"
  severity              = "ERROR"
  notification_channels = local.notification_channels
  user_labels           = merge(local.labels, { alert = "scheduler-attempt" })

  conditions {
    display_name = "Intento fallido de ${local.mon_scheduler_job}"

    condition_matched_log {
      filter = join(" AND ", [
        "resource.type = \"cloud_scheduler_job\"",
        "resource.labels.location = \"${var.region}\"",
        "resource.labels.job_id = \"${local.mon_scheduler_job}\"",
        "jsonPayload.\"@type\" = \"type.googleapis.com/google.cloud.scheduler.logging.AttemptFinished\"",
        "severity >= ERROR",
      ])
    }
  }

  # Obligatorio en condiciones de logs.
  alert_strategy {
    auto_close = "86400s"
    notification_rate_limit {
      period = "300s"
    }
  }

  documentation {
    content   = "Cloud Scheduler no pudo crear la ejecución de federala-prod-expirations. Revisar el evento AttemptFinished (código HTTP), los permisos de federala-prod-scheduler y la URI del Job. Determinar si el proceso corrió antes de reejecutarlo.\n\nEntorno: producción (cclf-produccion)."
    mime_type = "text/markdown"
  }

  depends_on = [google_project_service.apis]
}

# Uptime check de la API: habilitado en código (T11.5.A) con local.api_health_path = "/health".
# El apply y la validación operativa quedan pendientes: este cambio no aprovisiona GCP.
# Ventana de la política: alineación de 1200 s con ALIGN_NEXT_OLDER y duración de 60 s,
# frente al período de 300 s del chequeo (patrón recomendado por Google para check_passed).
# Tres regiones (el mínimo) cada 5 minutos: unas 26 000 ejecuciones al mes.
resource "google_monitoring_uptime_check_config" "api" {
  count = local.create_uptime ? 1 : 0

  project          = var.project_id
  display_name     = "Federala Prod - API health"
  period           = "300s"
  timeout          = "10s"
  selected_regions = ["SOUTH_AMERICA", "USA_VIRGINIA", "EUROPE"]
  user_labels      = local.labels

  http_check {
    path           = local.api_health_path
    port           = 443
    use_ssl        = true
    validate_ssl   = true
    request_method = "GET"

    accepted_response_status_codes {
      status_class = "STATUS_CLASS_2XX"
    }
  }

  monitored_resource {
    type = "uptime_url"
    labels = {
      project_id = var.project_id
      host       = trimprefix(google_cloud_run_v2_service.api[0].uri, "https://")
    }
  }

  depends_on = [google_project_service.apis]

  lifecycle {
    precondition {
      condition     = can(regex("^/[A-Za-z0-9/_-]*$", local.api_health_path))
      error_message = "api_health_path debe ser una ruta que empiece con /."
    }
  }
}

resource "google_monitoring_alert_policy" "uptime" {
  count = local.create_uptime ? 1 : 0

  project               = var.project_id
  display_name          = "Federala Prod - API - Uptime check"
  combiner              = "OR"
  severity              = "CRITICAL"
  notification_channels = local.notification_channels
  user_labels           = merge(local.labels, { alert = "api-uptime" })

  conditions {
    display_name = "Health check fallido desde 2 o más regiones"

    condition_threshold {
      filter          = "resource.type = \"uptime_url\" AND metric.type = \"monitoring.googleapis.com/uptime_check/check_passed\" AND metric.labels.check_id = \"${google_monitoring_uptime_check_config.api[0].uptime_check_id}\""
      comparison      = "COMPARISON_GT"
      threshold_value = 1
      duration        = "60s"

      aggregations {
        alignment_period     = "1200s"
        per_series_aligner   = "ALIGN_NEXT_OLDER"
        cross_series_reducer = "REDUCE_COUNT_FALSE"
        group_by_fields      = ["resource.label.project_id", "resource.label.host"]
      }

      trigger {
        count = 1
      }
    }
  }

  documentation {
    content   = "El health check de federala-prod-api falla desde al menos 2 regiones. Verificar la revisión activa, el estado del servicio en Cloud Run y los logs de arranque.\n\nEntorno: producción (cclf-produccion)."
    mime_type = "text/markdown"
  }
}

# Dashboard único: tres filas de 3 gráficos por componente (Cloud Run, Cloud SQL, Jobs).
locals {
  dashboard_charts = [
    # Cloud Run
    {
      title = "Cloud Run - Solicitudes por clase (req/s)"
      datasets = [{
        filter      = "${local.mon_filter_run} AND metric.type = \"run.googleapis.com/request_count\""
        aggregation = { alignmentPeriod = "60s", perSeriesAligner = "ALIGN_RATE", crossSeriesReducer = "REDUCE_SUM", groupByFields = ["metric.label.response_code_class"] }
      }]
    },
    {
      title = "Cloud Run - Errores 5xx por código (por 5 min)"
      datasets = [{
        filter      = "${local.mon_filter_run} AND metric.type = \"run.googleapis.com/request_count\" AND metric.labels.response_code_class = \"5xx\""
        aggregation = { alignmentPeriod = "300s", perSeriesAligner = "ALIGN_SUM", crossSeriesReducer = "REDUCE_SUM", groupByFields = ["metric.label.response_code"] }
      }]
    },
    {
      title = "Cloud Run - Latencia p50 / p95 / p99 (ms)"
      datasets = [for p in ["50", "95", "99"] : {
        filter      = "${local.mon_filter_run} AND metric.type = \"run.googleapis.com/request_latencies\""
        aggregation = { alignmentPeriod = "60s", perSeriesAligner = "ALIGN_DELTA", crossSeriesReducer = "REDUCE_PERCENTILE_${p}", groupByFields = ["resource.label.service_name"] }
      }]
    },
    {
      title = "Cloud Run - CPU p95 por revisión"
      datasets = [{
        filter      = "${local.mon_filter_run} AND metric.type = \"run.googleapis.com/container/cpu/utilizations\""
        aggregation = { alignmentPeriod = "60s", perSeriesAligner = "ALIGN_DELTA", crossSeriesReducer = "REDUCE_PERCENTILE_95", groupByFields = ["resource.label.revision_name"] }
      }]
    },
    {
      title = "Cloud Run - Memoria p99 por revisión"
      datasets = [{
        filter      = "${local.mon_filter_run} AND metric.type = \"run.googleapis.com/container/memory/utilizations\""
        aggregation = { alignmentPeriod = "60s", perSeriesAligner = "ALIGN_DELTA", crossSeriesReducer = "REDUCE_PERCENTILE_99", groupByFields = ["resource.label.revision_name"] }
      }]
    },
    {
      title = "Cloud Run - Instancias por estado"
      datasets = [{
        filter      = "${local.mon_filter_run} AND metric.type = \"run.googleapis.com/container/instance_count\""
        aggregation = { alignmentPeriod = "60s", perSeriesAligner = "ALIGN_MAX", crossSeriesReducer = "REDUCE_SUM", groupByFields = ["metric.label.state"] }
      }]
    },
    # Cloud SQL
    {
      title = "Cloud SQL - CPU"
      datasets = [{
        filter      = "${local.mon_filter_sql} AND metric.type = \"cloudsql.googleapis.com/database/cpu/utilization\""
        aggregation = { alignmentPeriod = "60s", perSeriesAligner = "ALIGN_MEAN" }
      }]
    },
    {
      title = "Cloud SQL - Memoria"
      datasets = [{
        filter      = "${local.mon_filter_sql} AND metric.type = \"cloudsql.googleapis.com/database/memory/utilization\""
        aggregation = { alignmentPeriod = "60s", perSeriesAligner = "ALIGN_MEAN" }
      }]
    },
    {
      title = "Cloud SQL - Conexiones por base (max_connections 50)"
      datasets = [{
        filter      = "${local.mon_filter_sql} AND metric.type = \"cloudsql.googleapis.com/database/postgresql/num_backends\""
        aggregation = { alignmentPeriod = "60s", perSeriesAligner = "ALIGN_MEAN", crossSeriesReducer = "REDUCE_SUM", groupByFields = ["metric.label.database"] }
      }]
    },
    {
      title = "Cloud SQL - Almacenamiento usado y capacidad (bytes)"
      datasets = [for m in ["bytes_used", "quota"] : {
        filter      = "${local.mon_filter_sql} AND metric.type = \"cloudsql.googleapis.com/database/disk/${m}\""
        aggregation = { alignmentPeriod = "300s", perSeriesAligner = "ALIGN_MEAN" }
      }]
    },
    {
      title = "Cloud SQL - Utilización del disco"
      datasets = [{
        filter      = "${local.mon_filter_sql} AND metric.type = \"cloudsql.googleapis.com/database/disk/utilization\""
        aggregation = { alignmentPeriod = "300s", perSeriesAligner = "ALIGN_MEAN" }
      }]
    },
    {
      title = "Cloud SQL - Operaciones de disco (lectura / escritura por s)"
      datasets = [for m in ["read_ops_count", "write_ops_count"] : {
        filter      = "${local.mon_filter_sql} AND metric.type = \"cloudsql.googleapis.com/database/disk/${m}\""
        aggregation = { alignmentPeriod = "60s", perSeriesAligner = "ALIGN_RATE" }
      }]
    },
    # Jobs
    {
      title = "Jobs - Ejecuciones por resultado (por hora)"
      datasets = [{
        filter      = "${local.mon_filter_jobs} AND metric.type = \"run.googleapis.com/job/completed_execution_count\""
        aggregation = { alignmentPeriod = "3600s", perSeriesAligner = "ALIGN_SUM", crossSeriesReducer = "REDUCE_SUM", groupByFields = ["resource.label.job_name", "metric.label.result"] }
      }]
    },
    {
      title = "Jobs - Ejecuciones fallidas (por hora)"
      datasets = [{
        filter      = "${local.mon_filter_jobs} AND metric.type = \"run.googleapis.com/job/completed_execution_count\" AND metric.labels.result = \"failed\""
        aggregation = { alignmentPeriod = "3600s", perSeriesAligner = "ALIGN_SUM", crossSeriesReducer = "REDUCE_SUM", groupByFields = ["resource.label.job_name"] }
      }]
    },
    {
      # Cantidad de ejecuciones activas por Job. No mide duración: la de cada ejecución está
      # en su detalle en Cloud Run.
      title = "Jobs - Ejecuciones en curso"
      datasets = [{
        filter      = "${local.mon_filter_jobs} AND metric.type = \"run.googleapis.com/job/running_executions\""
        aggregation = { alignmentPeriod = "60s", perSeriesAligner = "ALIGN_MAX", crossSeriesReducer = "REDUCE_SUM", groupByFields = ["resource.label.job_name"] }
      }]
    },
  ]
}

resource "google_monitoring_dashboard" "production" {
  project = var.project_id

  dashboard_json = jsonencode({
    displayName = "La Federala - Producción"
    mosaicLayout = {
      columns = 12
      # La API omite xPos e yPos cuando valen 0; se omiten también aquí para no generar diferencias en cada plan.
      tiles = [for i, chart in local.dashboard_charts : merge(
        i % 3 == 0 ? {} : { xPos = (i % 3) * 4 },
        i < 3 ? {} : { yPos = floor(i / 3) * 4 },
        {
          width  = 4
          height = 4
          widget = {
            title = chart.title
            xyChart = {
              dataSets = [for d in chart.datasets : {
                plotType        = "LINE"
                targetAxis      = "Y1"
                timeSeriesQuery = { timeSeriesFilter = { filter = d.filter, aggregation = d.aggregation } }
              }]
            }
          }
        }
      )]
    }
  })

  depends_on = [google_project_service.apis]
}
