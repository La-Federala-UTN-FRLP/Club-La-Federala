variable "project_id" {
  description = "ID del proyecto de Google Cloud de producción."
  type        = string

  # Esta configuración raíz administra solo el entorno productivo.
  validation {
    condition     = var.project_id == "cclf-produccion"
    error_message = "Este stack solo puede usarse con el proyecto cclf-produccion."
  }
}

variable "region" {
  description = "Región de la subred y de los recursos regionales de producción."
  type        = string
  default     = "southamerica-east1"

  # Cloud Run con Direct VPC egress debe estar en la misma región que la subred.
  validation {
    condition     = var.region == "southamerica-east1"
    error_message = "La región de producción es southamerica-east1."
  }
}

variable "subnet_cidr" {
  description = "Rango IPv4 primario de la subred de producción (Direct VPC egress de Cloud Run)."
  type        = string
  default     = "10.50.0.0/24"

  # Rango acordado para producción. Cambiarlo recrea la subred.
  validation {
    condition     = var.subnet_cidr == "10.50.0.0/24"
    error_message = "El rango de la subred de producción es 10.50.0.0/24."
  }
}

variable "psa_cidr" {
  description = "Rango interno reservado para Private Service Access (Cloud SQL con IP privada)."
  type        = string
  default     = "10.60.0.0/16"

  # Rango acordado para producción. Cambiarlo recrea la reserva de PSA.
  validation {
    condition     = var.psa_cidr == "10.60.0.0/16"
    error_message = "El rango de Private Service Access de producción es 10.60.0.0/16."
  }
}

variable "alert_email" {
  description = "Email que recibe las alertas de Cloud Monitoring. Vacío: no se crea el canal y las políticas solo abren incidentes en la consola."
  type        = string
  default     = ""

  validation {
    condition     = var.alert_email == "" || can(regex("^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$", var.alert_email))
    error_message = "alert_email debe ser una dirección de email o quedar vacío."
  }
}
