output "bucket_name" {
  description = "Nombre del bucket, para el bloque backend \"gcs\" de los demás stacks."
  value       = google_storage_bucket.tfstate.name
}

output "bucket_url" {
  description = "URL gs:// del bucket."
  value       = google_storage_bucket.tfstate.url
}

output "bucket_self_link" {
  description = "URI del recurso del bucket."
  value       = google_storage_bucket.tfstate.self_link
}
