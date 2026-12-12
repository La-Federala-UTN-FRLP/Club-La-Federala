# Si una API ya está habilitada, el apply solo la verifica y la incorpora al
# estado. Con disable_on_destroy = false, quitarla del código o destruir el stack
# no la deshabilita.
resource "google_project_service" "apis" {
  for_each = local.services

  project            = var.project_id
  service            = each.value
  disable_on_destroy = false
}
