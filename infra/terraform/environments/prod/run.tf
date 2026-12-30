# Cloud Run, Jobs y Scheduler (T8-T9).
#
# La imagen inicial sale de local.migrate_image, local.api_image y
# local.frontend_origin. Mientras estén vacíos, no se crea el recurso y no hay
# imagen desplegada. Después de crearlos, lifecycle.ignore_changes deja la
# imagen, el tráfico y el nombre de revisión de la API en manos de GitHub Actions.

locals {
  migrate_image_pattern   = "^southamerica-east1-docker.pkg.dev/cclf-produccion/federala-backend/migrate@sha256:[a-f0-9]{64}$"
  api_image_pattern       = "^southamerica-east1-docker.pkg.dev/cclf-produccion/federala-backend/api@sha256:[a-f0-9]{64}$"
  frontend_origin_pattern = "^https://[A-Za-z0-9.-]+$"

  create_migrate = local.migrate_image != ""
  # La API, el Job de vencimientos y el Scheduler salen juntos: los dos últimos
  # usan la imagen api, y la API no arranca sin origen.
  create_api = local.api_image != "" && local.frontend_origin != ""
}

resource "google_cloud_run_v2_job" "migrate" {
  count = local.create_migrate ? 1 : 0

  name     = "federala-prod-migrate"
  project  = var.project_id
  location = var.region

  labels              = merge(local.labels, { component = "migrate" })
  deletion_protection = true

  template {
    task_count  = 1
    parallelism = 1

    template {
      service_account = google_service_account.workload["federala-prod-migrate"].email
      timeout         = "900s"
      max_retries     = 0

      vpc_access {
        egress = "PRIVATE_RANGES_ONLY"
        network_interfaces {
          network    = google_compute_network.vpc.name
          subnetwork = google_compute_subnetwork.subnet.name
        }
      }

      containers {
        image = local.migrate_image

        resources {
          limits = {
            cpu    = "1"
            memory = "1Gi"
          }
        }

        env {
          name = "DATABASE_URL"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.app["database-url-migrate"].secret_id
              version = "1"
            }
          }
        }
        env {
          name = "DIRECT_URL"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.app["database-url-migrate"].secret_id
              version = "1"
            }
          }
        }
      }
    }
  }

  depends_on = [google_project_service.apis]

  lifecycle {
    precondition {
      condition     = can(regex(local.migrate_image_pattern, local.migrate_image))
      error_message = "migrate_image debe ser un digest migrate@sha256 del registro federala-backend."
    }
    prevent_destroy = true
    ignore_changes = [
      client,
      client_version,
      template[0].template[0].containers[0].image,
    ]
  }
}

resource "google_cloud_run_v2_job_iam_member" "migrate_deployer" {
  count = local.create_migrate ? 1 : 0

  project  = var.project_id
  location = var.region
  name     = google_cloud_run_v2_job.migrate[0].name
  role     = "roles/run.developer"
  member   = google_service_account.workload["federala-prod-deployer"].member
}

resource "google_cloud_run_v2_service" "api" {
  count = local.create_api ? 1 : 0

  name     = "federala-prod-api"
  project  = var.project_id
  location = var.region
  ingress  = "INGRESS_TRAFFIC_ALL"

  # Igual que staging: Cloud Run no autentica la petición. La sesión (cookie __session)
  # y RBAC los resuelve la aplicación. No se otorga roles/run.invoker a allUsers.
  invoker_iam_disabled = true

  labels              = merge(local.labels, { component = "api" })
  deletion_protection = true

  # Tope combinado de las revisiones que reciben tráfico. El de la plantilla (2) limita cada
  # revisión; sin este, una división de tráfico podría sumar más instancias. Con 5 conexiones
  # de Prisma por instancia, el peor caso del deploy es 2 (tráfico) + 2 (candidata sin tráfico)
  # instancias = 20 conexiones, más 5 del Job de vencimientos: dentro del límite 30 de federala_app.
  scaling {
    max_instance_count = 2
  }

  template {
    service_account                  = google_service_account.workload["federala-prod-web"].email
    execution_environment            = "EXECUTION_ENVIRONMENT_GEN2"
    timeout                          = "60s"
    max_instance_request_concurrency = 10

    scaling {
      min_instance_count = 0
      max_instance_count = 2
    }

    vpc_access {
      egress = "PRIVATE_RANGES_ONLY"
      network_interfaces {
        network    = google_compute_network.vpc.name
        subnetwork = google_compute_subnetwork.subnet.name
      }
    }

    containers {
      image = local.api_image

      resources {
        limits = {
          cpu    = "1"
          memory = "1Gi"
        }
        cpu_idle          = true
        startup_cpu_boost = true
      }

      env {
        name  = "NODE_ENV"
        value = "production"
      }
      env {
        name  = "GOOGLE_CLOUD_PROJECT"
        value = var.project_id
      }
      env {
        name  = "FRONTEND_URL"
        value = local.frontend_origin
      }
      env {
        name  = "STORAGE_PROVIDER"
        value = "gcs"
      }
      env {
        name  = "GCS_BUCKET"
        value = google_storage_bucket.files.name
      }
      env {
        name = "DATABASE_URL"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.app["database-url-app"].secret_id
            version = "1"
          }
        }
      }
    }
  }

  traffic {
    type    = "TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST"
    percent = 100
  }

  depends_on = [google_project_service.apis]

  lifecycle {
    precondition {
      condition     = can(regex(local.api_image_pattern, local.api_image)) && can(regex(local.frontend_origin_pattern, local.frontend_origin))
      error_message = "api_image debe ser un digest api@sha256 del registro federala-backend y frontend_origin un origen https sin ruta."
    }
    prevent_destroy = true
    ignore_changes = [
      client,
      client_version,
      traffic,
      template[0].containers[0].image,
      # El nombre lo fija gcloud en cada deploy del CD (--tag). Para cambiar la plantilla desde
      # Terraform hay que quitar esta línea en ese cambio: si no, se reenvía el nombre existente
      # y Cloud Run puede responder 409. Ver README, "Nombre de revisión de la API".
      template[0].revision,
    ]
  }
}

resource "google_cloud_run_v2_service_iam_member" "api_deployer_developer" {
  count = local.create_api ? 1 : 0

  project  = var.project_id
  location = var.region
  name     = google_cloud_run_v2_service.api[0].name
  role     = "roles/run.developer"
  member   = google_service_account.workload["federala-prod-deployer"].member
}

resource "google_cloud_run_v2_service_iam_member" "api_deployer_invoker" {
  count = local.create_api ? 1 : 0

  project  = var.project_id
  location = var.region
  name     = google_cloud_run_v2_service.api[0].name
  role     = "roles/run.invoker"
  member   = google_service_account.workload["federala-prod-deployer"].member
}

resource "google_cloud_run_v2_job" "expirations" {
  count = local.create_api ? 1 : 0

  name     = "federala-prod-expirations"
  project  = var.project_id
  location = var.region

  labels              = merge(local.labels, { component = "expirations" })
  deletion_protection = true

  template {
    task_count  = 1
    parallelism = 1

    template {
      service_account = google_service_account.workload["federala-prod-expirations"].email
      timeout         = "600s"
      max_retries     = 0

      vpc_access {
        egress = "PRIVATE_RANGES_ONLY"
        network_interfaces {
          network    = google_compute_network.vpc.name
          subnetwork = google_compute_subnetwork.subnet.name
        }
      }

      containers {
        image   = local.api_image
        command = ["node"]
        args    = ["dist/jobs/runExpirations.js"]

        resources {
          limits = {
            cpu    = "1"
            memory = "512Mi"
          }
        }

        env {
          name = "DATABASE_URL"
          value_source {
            secret_key_ref {
              secret  = google_secret_manager_secret.app["database-url-app"].secret_id
              version = "1"
            }
          }
        }
      }
    }
  }

  depends_on = [google_project_service.apis]

  lifecycle {
    precondition {
      condition     = can(regex(local.api_image_pattern, local.api_image))
      error_message = "api_image debe ser un digest api@sha256 del registro federala-backend."
    }
    prevent_destroy = true
    ignore_changes = [
      client,
      client_version,
      template[0].template[0].containers[0].image,
    ]
  }
}

resource "google_cloud_run_v2_job_iam_member" "expirations_deployer" {
  count = local.create_api ? 1 : 0

  project  = var.project_id
  location = var.region
  name     = google_cloud_run_v2_job.expirations[0].name
  role     = "roles/run.developer"
  member   = google_service_account.workload["federala-prod-deployer"].member
}

resource "google_cloud_run_v2_job_iam_member" "expirations_scheduler" {
  count = local.create_api ? 1 : 0

  project  = var.project_id
  location = var.region
  name     = google_cloud_run_v2_job.expirations[0].name
  role     = "roles/run.invoker"
  member   = google_service_account.workload["federala-prod-scheduler"].member
}

resource "google_cloud_scheduler_job" "expirations" {
  count = local.create_api ? 1 : 0

  name        = "federala-prod-expirations-daily"
  project     = var.project_id
  region      = var.region
  description = "Dispara el Job de vencimientos. Pausado hasta autorizar su activación."
  schedule    = "0 9 * * *"
  time_zone   = "America/Argentina/Buenos_Aires"
  paused      = true

  # El POST solo crea la ejecución. El Job tiene su propio timeout de 600 s.
  attempt_deadline = "60s"

  # Política: cero reintentos. No se declara retry_config porque retryCount y maxRetryDuration
  # valen 0 por defecto, y el provider no envía un retry_count = 0: el bloque dejaba una
  # diferencia permanente. Comprobar ambos valores en GCP antes de activar el Scheduler (README).

  http_target {
    http_method = "POST"
    uri         = "https://${var.region}-run.googleapis.com/apis/run.googleapis.com/v1/namespaces/${var.project_id}/jobs/${google_cloud_run_v2_job.expirations[0].name}:run"

    oauth_token {
      service_account_email = google_service_account.workload["federala-prod-scheduler"].email
      scope                 = "https://www.googleapis.com/auth/cloud-platform"
    }
  }

  depends_on = [google_project_service.apis]
}

# El deployer publica revisiones con la identidad de cada workload.
resource "google_service_account_iam_member" "deployer_act_as" {
  for_each = toset([
    "federala-prod-web",
    "federala-prod-migrate",
    "federala-prod-expirations",
  ])

  service_account_id = google_service_account.workload[each.key].name
  role               = "roles/iam.serviceAccountUser"
  member             = google_service_account.workload["federala-prod-deployer"].member
}

# Cloud Scheduler firma el token OIDC con esta cuenta. El permiso es solo sobre ella.
resource "google_service_account_iam_member" "scheduler_token_creator" {
  service_account_id = google_service_account.workload["federala-prod-scheduler"].name
  role               = "roles/iam.serviceAccountTokenCreator"
  member             = "serviceAccount:service-${local.project_number}@gcp-sa-cloudscheduler.iam.gserviceaccount.com"

  depends_on = [google_project_service.apis]
}
