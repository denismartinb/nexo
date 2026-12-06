terraform {
  required_providers {
    google = { source = "hashicorp/google", version = "7.25.0" }
  }
}

variable "project" { type = string }
variable "region" { type = string }
variable "kms_key" { type = string }

resource "google_storage_bucket" "sites" {
  name                        = "nexo-agente-sites-${var.project}"
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false

  encryption {
    default_kms_key_name = var.kms_key
  }

  versioning { enabled = true }
  lifecycle_rule {
    action { type = "Delete" }
    condition {
      days_since_noncurrent_time = 90
      with_state                 = "ARCHIVED"
    }
  }

  lifecycle {
    prevent_destroy = true
  }
}


output "bucket" { value = google_storage_bucket.sites.name }
