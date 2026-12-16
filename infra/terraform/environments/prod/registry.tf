# Imágenes "api" y "migrate" del backend. Tags inmutables: un tag publicado no
# puede moverse ni borrarse, como exige el CD (tag = SHA del commit).
resource "google_artifact_registry_repository" "backend" {
  project       = var.project_id
  location      = var.region
  repository_id = "federala-backend"
  description   = "Imágenes del backend de producción (api y migrate)."
  format        = "DOCKER"
  mode          = "STANDARD_REPOSITORY"

  docker_config {
    immutable_tags = true
  }

  # Sin cleanup_policies: la retención se define más adelante (ver README.md).

  labels = merge(local.labels, { component = "registry" })

  # Terraform no puede inferir que el repositorio necesita la API de Artifact Registry.
  depends_on = [google_project_service.apis]
}

# Publicar imágenes y listar tags, solo en este repositorio.
resource "google_artifact_registry_repository_iam_member" "backend_deployer" {
  project    = var.project_id
  location   = google_artifact_registry_repository.backend.location
  repository = google_artifact_registry_repository.backend.name
  role       = "roles/artifactregistry.writer"
  member     = google_service_account.workload["federala-prod-deployer"].member
}
