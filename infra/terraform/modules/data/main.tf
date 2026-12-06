terraform {
  required_providers {
    google = { source = "hashicorp/google", version = "7.25.0" }
  }
}

variable "project" { type = string }
variable "region" { type = string }
variable "kms_key" { type = string }

resource "google_storage_bucket" "artifacts" {
  name                        = "nexo-artifacts-agente-${var.project}"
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

  lifecycle_rule {
    action { type = "Delete" }
    condition {
      age            = 30
      matches_suffix = [".jpeg.b64"]
    }
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_firestore_database" "nexo" {
  name                              = "nexo-agente"
  location_id                       = var.region
  type                              = "FIRESTORE_NATIVE"
  delete_protection_state           = "DELETE_PROTECTION_ENABLED"
  deletion_policy                   = "ABANDON"
  point_in_time_recovery_enablement = "POINT_IN_TIME_RECOVERY_ENABLED"

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_storage_bucket" "browser_captures" {
  name                        = "nexo-agente-captures-${var.project}"
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false

  encryption {
    default_kms_key_name = var.kms_key
  }

  soft_delete_policy { retention_duration_seconds = 0 }

  lifecycle_rule {
    action { type = "Delete" }
    condition { age = 30 }
  }
}

output "database" { value = google_firestore_database.nexo.name }
output "artifacts_bucket" { value = google_storage_bucket.artifacts.name }
output "browser_captures_bucket" { value = google_storage_bucket.browser_captures.name }
