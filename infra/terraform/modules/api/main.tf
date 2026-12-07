terraform {
  required_providers {
    google = { source = "hashicorp/google", version = "7.25.0" }
  }
}

variable "name" { type = string }
variable "region" { type = string }
variable "audience" { type = string }
variable "iap" { type = bool }
variable "service_account" { type = string }
variable "vpc" { type = object({ network = string, subnetwork = string }) }
variable "image" { type = string }
variable "environment" { type = map(string) }
variable "secret_environment" {
  type    = map(object({ secret = string, version = string }))
  default = {}
}

resource "google_cloud_run_v2_service" "api" {
  name                = var.name
  location            = var.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  custom_audiences    = [var.audience]
  iap_enabled         = var.iap
  deletion_protection = true

  template {
    service_account                  = var.service_account
    timeout                          = "370s"
    max_instance_request_concurrency = 12
    scaling {
      min_instance_count = 1
      max_instance_count = 2
    }
    dynamic "vpc_access" {
      for_each = var.vpc == null ? [] : [var.vpc]
      content {
        egress = "PRIVATE_RANGES_ONLY"
        network_interfaces {
          network    = vpc_access.value.network
          subnetwork = vpc_access.value.subnetwork
        }
      }
    }
    containers {
      image = var.image
      dynamic "env" {
        for_each = var.environment
        content {
          name  = env.key
          value = env.value
        }
      }
      dynamic "env" {
        for_each = var.secret_environment
        content {
          name = env.key
          value_source {
            secret_key_ref {
              secret  = env.value.secret
              version = env.value.version
            }
          }
        }
      }
      resources {
        limits   = { cpu = "1", memory = "512Mi" }
        cpu_idle = true
      }
    }
  }

}

output "name" { value = google_cloud_run_v2_service.api.name }
output "url" { value = google_cloud_run_v2_service.api.uri }
