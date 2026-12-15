output "network_id" {
  description = "ID de la VPC (private_network de Cloud SQL)."
  value       = google_compute_network.vpc.id
}

output "network_name" {
  description = "Nombre de la VPC (Direct VPC egress de Cloud Run)."
  value       = google_compute_network.vpc.name
}

output "subnet_id" {
  description = "ID de la subred."
  value       = google_compute_subnetwork.subnet.id
}

output "subnet_name" {
  description = "Nombre de la subred (Direct VPC egress de Cloud Run)."
  value       = google_compute_subnetwork.subnet.name
}

output "psa_range_name" {
  description = "Nombre del rango reservado para Private Service Access (allocated_ip_range de Cloud SQL)."
  value       = google_compute_global_address.psa_range.name
}

output "psa_range_cidr" {
  description = "Rango CIDR reservado para Private Service Access."
  value       = "${google_compute_global_address.psa_range.address}/${google_compute_global_address.psa_range.prefix_length}"
}

output "psa_peering" {
  description = "Nombre del peering creado por Service Networking."
  value       = google_service_networking_connection.psa.peering
}

output "service_account_emails" {
  description = "Correos de las cuentas de servicio de producción, por account_id."
  value       = { for id, sa in google_service_account.workload : id => sa.email }
}

output "sql_instance_name" {
  description = "Nombre de la instancia de Cloud SQL."
  value       = google_sql_database_instance.main.name
}

output "sql_instance_connection_name" {
  description = "Nombre de conexión de la instancia (proyecto:región:instancia)."
  value       = google_sql_database_instance.main.connection_name
}

output "sql_private_ip" {
  description = "IP privada de la instancia, para armar las URLs de conexión fuera de Terraform."
  value       = google_sql_database_instance.main.private_ip_address
}

output "sql_database_name" {
  description = "Base de datos de la aplicación."
  value       = google_sql_database.app.name
}

output "files_bucket_name" {
  description = "Bucket de documentos (GCS_BUCKET del backend)."
  value       = google_storage_bucket.files.name
}

output "secret_ids" {
  description = "Nombres completos de los contenedores de secretos, sin versiones ni valores."
  value       = { for id, secret in google_secret_manager_secret.app : id => secret.name }
}

output "artifact_registry_repository" {
  description = "Ruta base de las imágenes Docker (api y migrate)."
  value       = "${google_artifact_registry_repository.backend.location}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.backend.repository_id}"
}

output "migrate_job_name" {
  description = "Job de migraciones. Null hasta que local.migrate_image tenga un digest."
  value       = one(google_cloud_run_v2_job.migrate[*].name)
}

output "api_service_name" {
  description = "Servicio de la API. Null hasta que existan digest y origen."
  value       = one(google_cloud_run_v2_service.api[*].name)
}

output "expirations_job_name" {
  description = "Job de vencimientos. Null hasta que existan digest y origen."
  value       = one(google_cloud_run_v2_job.expirations[*].name)
}

output "wif_provider_name" {
  description = "Nombre completo del provider de WIF, para google-github-actions/auth."
  value       = google_iam_workload_identity_pool_provider.github.name
}
