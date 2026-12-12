locals {
  # Mismas claves que staging y el bootstrap; el valor coincide con el entorno
  # "production" de GitHub Actions.
  labels = {
    environment = "production"
    managed-by  = "terraform"
  }

  # APIs que necesitan los recursos de este stack (justificación en README.md).
  services = toset([
    "cloudresourcemanager.googleapis.com",
    "compute.googleapis.com",
    "iam.googleapis.com",
    "servicenetworking.googleapis.com",
  ])

  # Una identidad por proceso, sin roles todavía: los permisos se otorgan
  # cuando existan los recursos sobre los que actúan.
  service_accounts = {
    "federala-prod-web" = {
      display_name = "Federala prod - API web"
      description  = "Identidad de ejecución del servicio Cloud Run de la API de producción."
    }
    "federala-prod-migrate" = {
      display_name = "Federala prod - Migraciones"
      description  = "Identidad del Job de Cloud Run que aplica las migraciones de base de datos (prisma migrate deploy) en producción."
    }
    "federala-prod-expirations" = {
      display_name = "Federala prod - Vencimientos"
      description  = "Identidad del Job de Cloud Run que procesa los vencimientos diarios de reservas y promociones en producción."
    }
    "federala-prod-scheduler" = {
      display_name = "Federala prod - Scheduler"
      description  = "Identidad con la que Cloud Scheduler invoca el Job de vencimientos de producción."
    }
    "federala-prod-deployer" = {
      display_name = "Federala prod - Deployer"
      description  = "Identidad del despliegue continuo de producción desde GitHub Actions, mediante Workload Identity Federation."
    }
  }
}
