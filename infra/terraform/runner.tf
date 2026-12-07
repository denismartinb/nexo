variable "nexo_runner_image" {
  type    = string
  default = null
  validation {
    condition     = var.nexo_runner_image == null || can(regex("^${var.region}-docker[.]pkg[.]dev/${var.project}/nexo-agente/nexo-runner@sha256:[a-f0-9]{64}$", var.nexo_runner_image))
    error_message = "Usa el digest de la imagen privada de nexo-runner."
  }
}

variable "nexo_engine" {
  type    = string
  default = "legacy"
  validation {
    condition     = contains(["legacy", "runner"], var.nexo_engine)
    error_message = "El motor debe ser legacy o runner."
  }
}

variable "nexo_runner_broker_service_account" {
  type    = string
  default = null
  validation {
    condition = var.nexo_runner_broker_service_account == null || contains([
      "nexo-agente-api@${var.project}.iam.gserviceaccount.com",
      "nexo-agente-broker@${var.project}.iam.gserviceaccount.com",
    ], coalesce(var.nexo_runner_broker_service_account, "default"))
    error_message = "El broker debe usar la SA API de Agente o su SA dedicada."
  }
}

variable "nexo_runner_store_url" {
  type    = string
  default = null
  validation {
    condition     = var.nexo_runner_store_url == null || can(regex("^https://nexo-agente-api[.]nexo-agente-runner[.]svc[.]cluster[.]local:8443/?$", var.nexo_runner_store_url))
    error_message = "La URL del broker debe apuntar a nexo-agente-api en el namespace nexo-agente-runner."
  }
}

variable "nexo_runner_proxy_ca" {
  type    = string
  default = null
}

variable "nexo_runner_npm_registry" {
  type    = string
  default = null
  validation {
    condition     = var.nexo_runner_npm_registry == null || can(regex("^https://nexo-agente-npm-proxy[.]nexo-agente-runner[.]svc[.]cluster[.]local:8443(/[^?#]*)?$", var.nexo_runner_npm_registry))
    error_message = "NPM_REGISTRY debe apuntar al proxy npm interno en el puerto 8443, sin credenciales."
  }
}

locals {
  runner_env = merge({ NEXO_ENGINE = var.nexo_engine }, var.nexo_runner_image == null ? {} : {
    NEXO_RUNNER_IMAGE           = var.nexo_runner_image
    NEXO_RUNNER_ENDPOINT        = google_container_cluster.autopilot.control_plane_endpoints_config[0].dns_endpoint_config[0].endpoint
    NEXO_RUNNER_QUEUE           = google_cloud_tasks_queue.runner.id
    NEXO_RUNNER_ARTIFACT_BUCKET = google_storage_bucket.agente_outputs.name
    }, var.nexo_runner_store_url == null ? {} : {
    NEXO_RUNNER_STORE_URL = var.nexo_runner_store_url
    }, var.nexo_runner_proxy_ca == null ? {} : {
    NEXO_RUNNER_PROXY_CA = var.nexo_runner_proxy_ca
    }, var.nexo_runner_npm_registry == null ? {} : {
    NPM_REGISTRY = var.nexo_runner_npm_registry
  })
}

resource "google_service_account" "runner" {
  account_id   = "nexo-agente-runner"
  display_name = "Nexo · Runner sin permisos directos sobre Firestore"
}

resource "google_service_account_iam_member" "runner_workload_identity" {
  service_account_id = google_service_account.runner.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "serviceAccount:${local.project}.svc.id.goog[nexo-agente-runner/nexo-agente-runner]"
}

locals {
  manage_runner_broker_identity = var.nexo_runner_broker_service_account == "nexo-agente-broker@${var.project}.iam.gserviceaccount.com"
  runner_broker_account_name    = local.manage_runner_broker_identity ? google_service_account.runner_broker[0].name : google_service_account.nexo["api"].name
  runner_broker_account_member  = local.manage_runner_broker_identity ? google_service_account.runner_broker[0].member : google_service_account.nexo["api"].member
}

resource "google_service_account" "runner_broker" {
  count        = local.manage_runner_broker_identity ? 1 : 0
  account_id   = "nexo-agente-broker"
  display_name = "Nexo · Proxy privado del runner"
}

moved {
  from = google_service_account.runner_broker
  to   = google_service_account.runner_broker[0]
}

resource "google_service_account_iam_member" "runner_broker_identity" {
  service_account_id = local.runner_broker_account_name
  role               = "roles/iam.workloadIdentityUser"
  member             = "serviceAccount:${local.project}.svc.id.goog[nexo-agente-runner/nexo-agente-broker]"
}

resource "google_cloud_run_v2_service_iam_member" "runner_broker_callbacks" {
  name     = module.callbacks.name
  location = local.region
  role     = "roles/run.invoker"
  member   = local.runner_broker_account_member
}

resource "google_project_iam_member" "runner_broker_vertex" {
  count   = local.manage_runner_broker_identity ? 1 : 0
  project = local.project
  role    = "roles/aiplatform.user"
  member  = local.runner_broker_account_member
}

moved {
  from = google_project_iam_member.runner_broker_vertex
  to   = google_project_iam_member.runner_broker_vertex[0]
}

resource "google_project_iam_member" "runner_connect" {
  for_each = var.nexo_runner_image == null ? {} : {
    api       = google_service_account.nexo["api"].member
    callbacks = google_service_account.callbacks.member
  }
  project = local.project
  role    = "roles/container.clusterViewer"
  member  = each.value
  condition {
    title      = "nexo_agente_runner_cluster_only"
    expression = "resource.type == 'container.googleapis.com/Cluster' && resource.name.endsWith('/locations/${local.region}/clusters/${google_container_cluster.autopilot.name}')"
  }
}

resource "google_cloud_tasks_queue" "runner" {
  name     = "nexo-agente-runner"
  location = local.region
  rate_limits {
    max_dispatches_per_second = 4
    max_concurrent_dispatches = 4
  }
  retry_config {
    max_attempts       = 10
    max_retry_duration = "900s"
    min_backoff        = "5s"
    max_backoff        = "60s"
  }
  depends_on = [google_project_service.cloud_tasks]
}

resource "google_cloud_tasks_queue_iam_member" "runner_enqueue" {
  for_each = {
    api       = google_service_account.nexo["api"].member
    callbacks = google_service_account.callbacks.member
  }
  name     = google_cloud_tasks_queue.runner.name
  location = google_cloud_tasks_queue.runner.location
  role     = "roles/cloudtasks.enqueuer"
  member   = each.value
}

resource "google_cloud_scheduler_job" "runner_heartbeat" {
  count            = var.nexo_engine == "runner" ? 1 : 0
  name             = "nexo-agente-runner-heartbeat"
  region           = local.region
  schedule         = "*/5 * * * *"
  attempt_deadline = "360s"

  http_target {
    uri         = "${module.callbacks.url}/internal/runner/heartbeat-sweep"
    http_method = "POST"
    oidc_token {
      service_account_email = google_service_account.scheduler.email
      audience              = module.callbacks.url
    }
  }
  depends_on = [google_cloud_run_v2_service_iam_member.callbacks_invoker]
  lifecycle {
    precondition {
      condition     = var.nexo_runner_image != null && var.nexo_runner_store_url != null
      error_message = "El motor runner requiere una imagen fijada por digest y la URL del proxy de API interna."
    }
  }
}

resource "google_firestore_index" "runner_heartbeat" {
  project     = local.project
  database    = local.live_database
  collection  = "missions"
  query_scope = "COLLECTION_GROUP"
  fields {
    field_path = "state"
    order      = "ASCENDING"
  }
  fields {
    field_path = "heartbeatAt"
    order      = "ASCENDING"
  }
}

resource "google_firestore_field" "runner_sweep" {
  for_each   = toset(["attentionSweepAt", "deleteSeq", "waitSweepAt", "retryAt"])
  project    = local.project
  database   = local.live_database
  collection = "missions"
  field      = each.key
  index_config {
    indexes {
      order       = "ASCENDING"
      query_scope = "COLLECTION_GROUP"
    }
  }
}

resource "google_firestore_index" "runner_missions_state" {
  project    = local.project
  database   = local.live_database
  collection = "missions"
  fields {
    field_path = "state"
    order      = "ASCENDING"
  }
  fields {
    field_path = "updatedAt"
    order      = "DESCENDING"
  }
}
