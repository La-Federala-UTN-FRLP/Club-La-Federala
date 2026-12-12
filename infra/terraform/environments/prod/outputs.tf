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
