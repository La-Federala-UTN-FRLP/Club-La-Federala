# Instancia PostgreSQL de producción. db-g1-small es un tier de núcleo
# compartido sin SLA: riesgo aceptado y documentado en README.md.
resource "google_sql_database_instance" "main" {
  name             = "federala-prod-db"
  project          = var.project_id
  region           = var.region
  database_version = "POSTGRES_17"

  # Protección en Terraform; settings.deletion_protection_enabled protege además
  # contra borrados desde la consola, gcloud o la API.
  deletion_protection = true

  settings {
    # Explícita: en PostgreSQL 16+ la API asume ENTERPRISE_PLUS, que no admite
    # tiers de núcleo compartido.
    edition           = "ENTERPRISE"
    tier              = "db-g1-small"
    availability_type = "ZONAL"
    activation_policy = "ALWAYS"

    disk_type             = "PD_SSD"
    disk_size             = 20
    disk_autoresize       = true
    disk_autoresize_limit = 40

    deletion_protection_enabled = true

    # Conexión TCP directa por IP privada desde Cloud Run (Direct VPC egress).
    connector_enforcement = "NOT_REQUIRED"

    user_labels = merge(local.labels, { component = "database" })

    ip_configuration {
      ipv4_enabled       = false
      private_network    = google_compute_network.vpc.id
      allocated_ip_range = google_compute_global_address.psa_range.name
      ssl_mode           = "ENCRYPTED_ONLY"
    }

    # 05:00 UTC = 02:00 en Argentina (UTC-3, sin horario de verano).
    backup_configuration {
      enabled                        = true
      start_time                     = "05:00"
      location                       = var.region
      point_in_time_recovery_enabled = true
      transaction_log_retention_days = 7

      backup_retention_settings {
        retained_backups = 7
        retention_unit   = "COUNT"
      }
    }

    # Domingo (día 7) 08:00 UTC = domingo 05:00 en Argentina.
    maintenance_window {
      day          = 7
      hour         = 8
      update_track = "stable"
    }
  }

  lifecycle {
    prevent_destroy = true
    # Con crecimiento automático, el tamaño real supera al declarado; sin esto,
    # cada plan intentaría volver a 20 GB y el disco no puede reducirse.
    ignore_changes = [settings[0].disk_size]
  }

  # La IP privada exige que la conexión PSA exista antes de crear la instancia,
  # y Terraform no lo infiere: la instancia solo referencia la red y el rango.
  depends_on = [
    google_project_service.apis,
    google_service_networking_connection.psa,
  ]
}

# Base de la aplicación. Los roles federala_migrate y federala_app no se crean
# aquí: los crea un bootstrap SQL versionado en un bloque operativo posterior.
resource "google_sql_database" "app" {
  name     = "federala_production"
  project  = var.project_id
  instance = google_sql_database_instance.main.name

  lifecycle {
    prevent_destroy = true
  }
}
