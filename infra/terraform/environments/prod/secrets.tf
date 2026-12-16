# Solo los contenedores. No hay google_secret_manager_secret_version: los valores
# los carga un procedimiento independiente por entrada segura y nunca pasan por
# variables, planes ni estados de Terraform.
resource "google_secret_manager_secret" "app" {
  for_each = local.secret_accessors

  project   = var.project_id
  secret_id = each.key

  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }

  labels = merge(local.labels, { component = "secrets" })

  deletion_protection = true

  # Terraform no puede inferir que los secretos necesitan la API de Secret Manager.
  depends_on = [google_project_service.apis]
}

# Acceso por secreto y por identidad, nunca a nivel de proyecto.
resource "google_secret_manager_secret_iam_member" "accessor" {
  for_each = local.secret_accessor_bindings

  project   = var.project_id
  secret_id = google_secret_manager_secret.app[each.value.secret].secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = google_service_account.workload[each.value.account].member
}
