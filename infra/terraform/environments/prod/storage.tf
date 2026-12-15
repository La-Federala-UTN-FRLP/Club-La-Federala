# Documentos de la aplicación (lotes, ventas, personas). Bucket privado: el
# navegador accede solo mediante URLs firmadas de lectura.
resource "google_storage_bucket" "files" {
  name     = "federala-prod-files-915515912600"
  project  = var.project_id
  location = upper(var.region)

  storage_class               = "STANDARD"
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false

  # El backend sube con ifGenerationMatch = 0: nunca sobrescribe un objeto.
  versioning {
    enabled = false
  }

  soft_delete_policy {
    retention_duration_seconds = 604800
  }

  # Sin bloque encryption: cifrado administrado por Google.

  # La vista previa de documentos hace fetch de la URL firmada desde el frontend. Igual que
  # staging: solo GET desde el origen exacto de Hosting, sin comodines. El bucket sigue privado.
  dynamic "cors" {
    for_each = local.frontend_origin == "" ? [] : [local.frontend_origin]
    content {
      origin          = [cors.value]
      method          = ["GET"]
      response_header = ["Content-Type"]
      max_age_seconds = 3600
    }
  }

  labels = merge(local.labels, { component = "files" })

  lifecycle {
    prevent_destroy = true
  }

  # Terraform no puede inferir que el bucket necesita la API de Storage.
  depends_on = [google_project_service.apis]
}

# Crear, leer y borrar objetos, solo en este bucket. No incluye el bucket de estado.
resource "google_storage_bucket_iam_member" "files_web" {
  bucket = google_storage_bucket.files.name
  role   = "roles/storage.objectUser"
  member = google_service_account.workload["federala-prod-web"].member
}
