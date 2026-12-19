# Federación de identidad para GitHub Actions: el CD de producción obtiene
# credenciales de corta duración del deployer sin claves permanentes.
resource "google_iam_workload_identity_pool" "github" {
  project                   = var.project_id
  workload_identity_pool_id = "github-actions"
  display_name              = "GitHub Actions"
  description               = "Identidades federadas de GitHub Actions para el despliegue de producción."

  # Terraform no puede inferir que el pool necesita la API de IAM.
  depends_on = [google_project_service.apis]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  project                            = var.project_id
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "federala-production"
  display_name                       = "Federala production"
  description                        = "Solo production-cd.yml en main, por workflow_dispatch y con el environment produccion-gcp."

  # Cada campo usado en la condición debe estar mapeado. Si el token no trae el
  # claim environment (job sin environment), el mapeo falla y el token se rechaza.
  attribute_mapping = {
    "google.subject"                = "assertion.sub"
    "attribute.repository_owner_id" = "assertion.repository_owner_id"
    "attribute.repository_id"       = "assertion.repository_id"
    "attribute.ref"                 = "assertion.ref"
    "attribute.workflow_ref"        = "assertion.workflow_ref"
    "attribute.event_name"          = "assertion.event_name"
    "attribute.environment"         = "assertion.environment"
  }

  attribute_condition = join(" && ", [
    "attribute.repository_owner_id == '${local.github.repository_owner_id}'",
    "attribute.repository_id == '${local.github.repository_id}'",
    "attribute.ref == '${local.github.ref}'",
    "attribute.workflow_ref == '${local.github.workflow_ref}'",
    "attribute.event_name == '${local.github.event_name}'",
    "attribute.environment == '${local.github.environment}'",
  ])

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

# Solo los tokens del repositorio autorizado que además cumplen la condición del
# provider pueden actuar como el deployer.
resource "google_service_account_iam_member" "deployer_wif" {
  service_account_id = google_service_account.workload["federala-prod-deployer"].name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository_id/${local.github.repository_id}"
}
