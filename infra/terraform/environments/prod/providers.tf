# Autenticación mediante Application Default Credentials: no se declaran
# credenciales, claves ni cuentas de servicio en el código.
provider "google" {
  project = var.project_id
  region  = var.region
}
