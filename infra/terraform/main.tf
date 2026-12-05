terraform {
  required_version = "~> 1.13"

  backend "gcs" {
    bucket = "nexo-tfstate-mov-dev19"
    prefix = "phase0/base"
  }

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "7.13.0"
    }
  }
}

locals {
  project = "mov-dev19"
  region  = "europe-west1"
  apis = toset([
    "cloudkms.googleapis.com",
    "container.googleapis.com",
    "firestore.googleapis.com",
    "iamcredentials.googleapis.com",
  ])
  service_accounts = {
    api           = "API"
    orchestrator  = "Orquestador"
    claude-runner = "Runner personal de Claude"
    operator      = "Operador"
    gke-nodes     = "Nodos Autopilot"
  }
  project_roles = {
    api-vertex             = { account = "api", role = "roles/aiplatform.user" }
    orchestrator-vertex    = { account = "orchestrator", role = "roles/aiplatform.user" }
    orchestrator-firestore = { account = "orchestrator", role = "roles/datastore.user" }
    gke-nodes              = { account = "gke-nodes", role = "roles/container.defaultNodeServiceAccount" }
  }
  bucket_roles = {
    api          = "roles/storage.objectViewer"
    orchestrator = "roles/storage.objectAdmin"
    operator     = "roles/storage.objectAdmin"
  }
}

provider "google" {
  project        = local.project
  region         = local.region
  default_labels = { app = "nexo" }
}

data "google_storage_project_service_account" "gcs" {
  project = local.project

  depends_on = [google_storage_bucket.tfstate]
}

resource "google_project_service" "api" {
  for_each = local.apis
  service  = each.key

  disable_on_destroy         = false
  disable_dependent_services = false
}

resource "google_service_account" "nexo" {
  for_each     = local.service_accounts
  account_id   = "nexo-${each.key}"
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
  repository_id = "nexo"
  description   = "Imágenes de Nexo"
  format        = "DOCKER"

  docker_config {
    immutable_tags = true
  }
}

resource "google_kms_key_ring" "nexo" {
  name     = "nexo"
  location = local.region

  depends_on = [google_project_service.api["cloudkms.googleapis.com"]]
}

resource "google_kms_crypto_key" "data" {
  name            = "nexo-data"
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

resource "google_storage_bucket" "artifacts" {
  name                        = "nexo-artifacts-${local.project}"
  location                    = local.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false

  encryption {
    default_kms_key_name = google_kms_crypto_key.data.id
  }

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [google_kms_crypto_key_iam_member.storage]
}

resource "google_storage_bucket_iam_member" "artifacts" {
  for_each = local.bucket_roles
  bucket   = google_storage_bucket.artifacts.name
  role     = each.value
  member   = google_service_account.nexo[each.key].member
}

resource "google_storage_bucket" "tfstate" {
  name                        = "nexo-tfstate-${local.project}"
  location                    = local.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false

  versioning {
    enabled = true
  }

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_firestore_database" "nexo" {
  name                              = "nexo"
  location_id                       = local.region
  type                              = "FIRESTORE_NATIVE"
  delete_protection_state           = "DELETE_PROTECTION_ENABLED"
  deletion_policy                   = "ABANDON"
  point_in_time_recovery_enablement = "POINT_IN_TIME_RECOVERY_DISABLED"

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [google_project_service.api["firestore.googleapis.com"]]
}

resource "google_compute_network" "nexo" {
  name                    = "nexo-vpc"
  auto_create_subnetworks = false
  routing_mode            = "REGIONAL"
}

resource "google_compute_subnetwork" "nexo" {
  name                     = "nexo-subnet"
  network                  = google_compute_network.nexo.id
  region                   = local.region
  ip_cidr_range            = "10.20.0.0/24"
  private_ip_google_access = true

  secondary_ip_range {
    range_name    = "nexo-pods"
    ip_cidr_range = "10.21.0.0/20"
  }

  secondary_ip_range {
    range_name    = "nexo-services"
    ip_cidr_range = "10.22.0.0/24"
  }
}

resource "google_container_cluster" "autopilot" {
  name                = "nexo-autopilot"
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
    cluster_secondary_range_name  = "nexo-pods"
    services_secondary_range_name = "nexo-services"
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
  member             = "serviceAccount:${local.project}.svc.id.goog[nexo/nexo-claude-runner]"

  depends_on = [google_container_cluster.autopilot]
}

output "cluster_dns_endpoint" {
  value = google_container_cluster.autopilot.control_plane_endpoints_config[0].dns_endpoint_config[0].endpoint
}

output "api_service_account" {
  value = google_service_account.nexo["api"].email
}
