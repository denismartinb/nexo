terraform {
  required_version = "~> 1.13"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "7.25.0"
    }
  }
}

locals {
  project = var.project
  region  = var.region
  apis = toset([
    "cloudkms.googleapis.com",
    "container.googleapis.com",
    "firestore.googleapis.com",
    "iamcredentials.googleapis.com",
    "iam.googleapis.com",
    "sts.googleapis.com",
    "compute.googleapis.com",
    "aiplatform.googleapis.com",
    "logging.googleapis.com",
    "cloudtrace.googleapis.com",
    "artifactregistry.googleapis.com",
    "run.googleapis.com",
    "cloudscheduler.googleapis.com",
    "secretmanager.googleapis.com",
    "pubsub.googleapis.com",
    "monitoring.googleapis.com",
    "iap.googleapis.com",
  ])
  service_accounts = {
    api           = "API"
    orchestrator  = "Orquestador"
    claude-runner = "Runner personal de Claude"
    operator      = "Operador"
    gke-nodes     = "Nodos Autopilot"
  }
  project_roles = {
    api-vertex          = { account = "api", role = "roles/aiplatform.user" }
    api-trace           = { account = "api", role = "roles/cloudtrace.agent" }
    orchestrator-vertex = { account = "orchestrator", role = "roles/aiplatform.user" }
    gke-nodes           = { account = "gke-nodes", role = "roles/container.defaultNodeServiceAccount" }
  }
  bucket_roles = {
    api          = "roles/storage.objectViewer"
    orchestrator = "roles/storage.objectAdmin"
    operator     = "roles/storage.objectAdmin"
  }
}

data "google_storage_project_service_account" "gcs" {
  project = local.project
}

resource "google_project_service" "api" {
  for_each = local.apis
  service  = each.key

  disable_on_destroy         = false
  disable_dependent_services = false
}

resource "google_service_account" "nexo" {
  for_each     = local.service_accounts
  account_id   = "nexo-agente-${each.key}"
  display_name = "Nexo · ${each.value}"
}

resource "google_project_iam_member" "runtime" {
  for_each = local.project_roles
  project  = local.project
  role     = each.value.role
  member   = google_service_account.nexo[each.value.account].member

  depends_on = [google_project_service.api]
}

resource "google_artifact_registry_repository" "nexo" {
  location      = local.region
  repository_id = "nexo-agente"
  depends_on    = [google_project_service.api["artifactregistry.googleapis.com"]]
  description   = "Imágenes de Nexo"
  format        = "DOCKER"

  docker_config {
    immutable_tags = true
  }
}

resource "google_kms_key_ring" "nexo" {
  name     = "nexo-agente"
  location = local.region

  depends_on = [google_project_service.api["cloudkms.googleapis.com"]]
}

resource "google_kms_crypto_key" "data" {
  name            = "nexo-agente-data"
  key_ring        = google_kms_key_ring.nexo.id
  rotation_period = "7776000s"

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_kms_crypto_key_iam_member" "storage" {
  crypto_key_id = google_kms_crypto_key.data.id
  role          = "roles/cloudkms.cryptoKeyEncrypterDecrypter"
  member        = "serviceAccount:${data.google_storage_project_service_account.gcs.email_address}"
}

resource "google_storage_bucket_iam_member" "artifacts" {
  for_each = local.bucket_roles
  bucket   = module.data.artifacts_bucket
  role     = each.value
  member   = google_service_account.nexo[each.key].member
}

resource "google_compute_network" "nexo" {
  name                    = "nexo-agente-vpc"
  auto_create_subnetworks = false
  routing_mode            = "REGIONAL"
}

resource "google_compute_subnetwork" "nexo" {
  name                     = "nexo-agente-subnet"
  network                  = google_compute_network.nexo.id
  region                   = local.region
  ip_cidr_range            = "10.20.0.0/24"
  private_ip_google_access = true

  secondary_ip_range {
    range_name    = "nexo-agente-pods"
    ip_cidr_range = "10.21.0.0/20"
  }

  secondary_ip_range {
    range_name    = "nexo-agente-services"
    ip_cidr_range = "10.22.0.0/24"
  }
}

resource "google_container_cluster" "autopilot" {
  name                = "nexo-agente-autopilot"
  location            = local.region
  network             = google_compute_network.nexo.id
  subnetwork          = google_compute_subnetwork.nexo.id
  enable_autopilot    = true
  deletion_protection = true

  release_channel {
    channel = "REGULAR"
  }

  cluster_autoscaling {
    auto_provisioning_defaults {
      service_account = google_service_account.nexo["gke-nodes"].email
    }
  }

  ip_allocation_policy {
    cluster_secondary_range_name  = "nexo-agente-pods"
    services_secondary_range_name = "nexo-agente-services"
  }

  private_cluster_config {
    enable_private_nodes    = true
    enable_private_endpoint = true
  }

  control_plane_endpoints_config {
    dns_endpoint_config {
      allow_external_traffic = true
    }
    ip_endpoints_config {
      enabled = false
    }
  }

  workload_identity_config {
    workload_pool = "${local.project}.svc.id.goog"
  }

  depends_on = [
    google_project_service.api,
    google_project_iam_member.runtime["gke-nodes"],
  ]
}

resource "google_service_account_iam_member" "claude_workload" {
  service_account_id = google_service_account.nexo["claude-runner"].name
  role               = "roles/iam.workloadIdentityUser"
  member             = "serviceAccount:${local.project}.svc.id.goog[nexo-agente/nexo-claude-runner]"

  depends_on = [google_container_cluster.autopilot]
}

output "cluster_dns_endpoint" {
  value = google_container_cluster.autopilot.control_plane_endpoints_config[0].dns_endpoint_config[0].endpoint
}

output "api_service_account" {
  value = google_service_account.nexo["api"].email
}

module "data" {
  source     = "./modules/data"
  project    = var.project
  region     = var.region
  kms_key    = google_kms_crypto_key.data.id
  depends_on = [google_kms_crypto_key_iam_member.storage, google_project_service.api["firestore.googleapis.com"]]
}

resource "google_storage_bucket_iam_member" "browser_captures" {
  bucket = module.data.browser_captures_bucket
  role   = "roles/storage.objectUser"
  member = google_service_account.nexo["api"].member
}

output "browser_captures_bucket" {
  value = module.data.browser_captures_bucket
}

output "api_service_account_unique_id" {
  value = google_service_account.nexo["api"].unique_id
}
