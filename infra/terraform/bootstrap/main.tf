locals {
  # Claves alineadas con las etiquetas de staging (environment, component).
  labels = {
    environment = "production"
    component   = "terraform-state"
    managed-by  = "terraform"
  }
}

resource "google_storage_bucket" "tfstate" {
  name    = var.bucket_name
  project = var.project_id
  # Cloud Storage informa la ubicación en mayúsculas; así se evita un diff permanente.
  location = upper(var.region)

  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false

  # Cada escritura del estado conserva la versión anterior como objeto no actual.
  versioning {
    enabled = true
  }

  soft_delete_policy {
    retention_duration_seconds = var.soft_delete_retention_days * 86400
  }

  # Sin bloque encryption: el bucket usa el cifrado administrado por Google.

  labels = local.labels

  lifecycle {
    prevent_destroy = true
  }
}
