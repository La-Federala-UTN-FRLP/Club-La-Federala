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
  # Sin bloque cors: el origen del frontend productivo todavía no está definido
  # y no se admiten comodines. Ver README.md antes de habilitar descargas.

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
