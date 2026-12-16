# Identidades sin claves. Cada permiso se otorga junto al recurso al que se
# refiere (storage.tf, secrets.tf, registry.tf, wif.tf) o, si es sobre una
# identidad, en este archivo. La matriz completa está en README.md.
resource "google_service_account" "workload" {
  for_each = local.service_accounts

  project      = var.project_id
  account_id   = each.key
  display_name = each.value.display_name
  description  = each.value.description

  # Terraform no puede inferir que las cuentas necesitan la API de IAM habilitada.
  depends_on = [google_project_service.apis]
}

# Rol mínimo para firmar URLs V4 sin clave privada: el backend llama a
# IAM Credentials signBlob con la identidad del propio servicio.
# iam.serviceAccounts.signBlob figura como SUPPORTED en roles personalizados.
resource "google_project_iam_custom_role" "url_signer" {
  project     = var.project_id
  role_id     = "federalaUrlSigner"
  title       = "Federala - Firma de URLs"
  description = "Solo iam.serviceAccounts.signBlob, para firmar URLs de Cloud Storage sin clave."
  permissions = ["iam.serviceAccounts.signBlob"]

  # Terraform no puede inferir que el rol necesita la API de IAM.
  depends_on = [google_project_service.apis]
}

# Concedido sobre la propia cuenta web, no sobre el proyecto: solo puede firmar
# como sí misma.
resource "google_service_account_iam_member" "web_url_signer" {
  service_account_id = google_service_account.workload["federala-prod-web"].name
  role               = google_project_iam_custom_role.url_signer.name
  member             = google_service_account.workload["federala-prod-web"].member
}

# Publicar Firebase Hosting desde el CD (operación hosting de production-cd.yml). Hosting no
# admite IAM por sitio: el rol se otorga sobre el proyecto y solo incluye permisos de Hosting.
resource "google_project_iam_member" "deployer_firebase_hosting" {
  project = var.project_id
  role    = "roles/firebasehosting.admin"
  member  = google_service_account.workload["federala-prod-deployer"].member
}
