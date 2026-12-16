variable "project_id" {
  description = "ID del proyecto de Google Cloud de producción."
  type        = string

  # Esta configuración raíz administra solo el bucket de estado de producción.
  validation {
    condition     = var.project_id == "cclf-produccion"
    error_message = "Este bootstrap solo puede usarse con el proyecto cclf-produccion."
  }
}

variable "region" {
  description = "Región del bucket de estado."
  type        = string
  default     = "southamerica-east1"

  validation {
    condition     = can(regex("^[a-z]+-[a-z]+[0-9]+$", var.region))
    error_message = "region debe ser una región de Google Cloud, por ejemplo southamerica-east1."
  }
}

variable "bucket_name" {
  description = "Nombre global del bucket que guardará el estado remoto de Terraform."
  type        = string

  validation {
    # Sin puntos: los nombres con puntos exigen verificar un dominio.
    condition     = can(regex("^[a-z0-9][a-z0-9_-]{1,61}[a-z0-9]$", var.bucket_name)) && !startswith(var.bucket_name, "goog")
    error_message = "bucket_name debe tener 3 a 63 caracteres (minúsculas, dígitos, guiones o guiones bajos), empezar y terminar con letra o dígito, y no empezar con \"goog\"."
  }
}

variable "soft_delete_retention_days" {
  description = "Días que Cloud Storage conserva los objetos borrados (soft delete)."
  type        = number
  default     = 7

  validation {
    condition     = var.soft_delete_retention_days == floor(var.soft_delete_retention_days) && var.soft_delete_retention_days >= 7 && var.soft_delete_retention_days <= 90
    error_message = "soft_delete_retention_days debe ser un entero entre 7 y 90 (límites de Cloud Storage)."
  }
}
