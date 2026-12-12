# Solo se crean las identidades. No hay claves, roles ni vínculos de WIF: cada
# permiso se otorgará en la etapa que cree el recurso correspondiente.
resource "google_service_account" "workload" {
  for_each = local.service_accounts

  project      = var.project_id
  account_id   = each.key
  display_name = each.value.display_name
  description  = each.value.description

  # Terraform no puede inferir que las cuentas necesitan la API de IAM habilitada.
  depends_on = [google_project_service.apis]
}
