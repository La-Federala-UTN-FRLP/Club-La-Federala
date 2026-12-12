resource "google_compute_network" "vpc" {
  name                    = "federala-prod-vpc"
  project                 = var.project_id
  auto_create_subnetworks = false
  routing_mode            = "REGIONAL"

  # Terraform no puede inferir que la red necesita la API de Compute habilitada.
  depends_on = [google_project_service.apis]
}

resource "google_compute_subnetwork" "subnet" {
  name          = "federala-prod-subnet"
  project       = var.project_id
  region        = var.region
  network       = google_compute_network.vpc.id
  ip_cidr_range = var.subnet_cidr
  stack_type    = "IPV4_ONLY"

  # Permite llegar a las APIs de Google por IP interna, sin IP pública ni NAT.
  private_ip_google_access = true
}

# Rango interno asignado al productor de servicios (Cloud SQL) para la conexión
# de Private Service Access.
resource "google_compute_global_address" "psa_range" {
  name          = "federala-prod-psa-range"
  project       = var.project_id
  network       = google_compute_network.vpc.id
  address_type  = "INTERNAL"
  purpose       = "VPC_PEERING"
  address       = split("/", var.psa_cidr)[0]
  prefix_length = tonumber(split("/", var.psa_cidr)[1])

  labels = merge(local.labels, { component = "network" })
}

# Las APIs que usa (Service Networking y Resource Manager) quedan habilitadas
# antes por la dependencia transitiva a través de la red.
resource "google_service_networking_connection" "psa" {
  network                 = google_compute_network.vpc.id
  service                 = "servicenetworking.googleapis.com"
  reserved_peering_ranges = [google_compute_global_address.psa_range.name]
}
