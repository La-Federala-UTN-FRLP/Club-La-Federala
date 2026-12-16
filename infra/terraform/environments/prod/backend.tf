# Estado en el bucket creado por el bootstrap, con un prefijo propio:
# production/default.tfstate y su bloqueo production/default.tflock.
terraform {
  backend "gcs" {
    bucket = "cclf-produccion-tfstate-915515912600"
    prefix = "production"
  }
}
