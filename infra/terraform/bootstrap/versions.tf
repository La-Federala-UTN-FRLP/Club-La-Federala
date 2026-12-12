terraform {
  # Versión validada localmente con Terraform 1.17.3.
  required_version = ">= 1.17.0, < 2.0.0"

  required_providers {
    google = {
      source = "hashicorp/google"
      # 8.12.0 es la última versión estable al implementar T2.3 (17/11/2026).
      # "~> 8.12" acepta parches y menores de la serie 8, sin saltar a 9.x.
      version = "~> 8.12"
    }
  }

  # Backend definitivo: el estado del bootstrap vive en el mismo bucket que crea,
  # bajo un prefijo propio. El bucket se creó antes con backend local; el
  # procedimiento de creación y de migración está en README.md.
  backend "gcs" {
    bucket = "cclf-produccion-tfstate-915515912600"
    prefix = "bootstrap"
  }
}
