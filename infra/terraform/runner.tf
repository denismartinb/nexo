variable "nexo_runner_image" {
  type    = string
  default = null
  validation {
    condition     = var.nexo_runner_image == null || can(regex("^europe-west1-docker[.]pkg[.]dev/mov-dev19/nexo/nexo-runner@sha256:[a-f0-9]{64}$", var.nexo_runner_image))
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
  default = "nexo-agente-broker@mov-dev19.iam.gserviceaccount.com"
  validation {
    condition     = can(regex("^nexo-agente-[a-z0-9-]+@mov-dev19[.]iam[.]gserviceaccount[.]com$", var.nexo_runner_broker_service_account))
    error_message = "El broker requiere una cuenta de servicio dedicada a nexo-agente en mov-dev19."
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
  manage_runner_broker_identity = var.nexo_runner_broker_service_account == "nexo-agente-broker@mov-dev19.iam.gserviceaccount.com"
  runner_broker_service_account = local.manage_runner_broker_identity ? google_service_account.runner_broker[0].name : "projects/${local.project}/serviceAccounts/${var.nexo_runner_broker_service_account}"
  runner_env = merge({ NEXO_ENGINE = var.nexo_engine }, var.nexo_runner_image == null ? {} : {
    NEXO_RUNNER_IMAGE    = var.nexo_runner_image
    NEXO_RUNNER_ENDPOINT = google_container_cluster.autopilot.control_plane_endpoints_config[0].dns_endpoint_config[0].endpoint
    NEXO_RUNNER_QUEUE    = google_cloud_tasks_queue.runner.id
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
  service_account_id = local.runner_broker_service_account
  role               = "roles/iam.workloadIdentityUser"
  member             = "serviceAccount:${local.project}.svc.id.goog[nexo-agente-runner/nexo-agente-broker]"
}

resource "google_cloud_run_v2_service_iam_member" "runner_broker_callbacks" {
  name     = google_cloud_run_v2_service.callbacks.name
  location = local.region
  role     = "roles/run.invoker"
  member   = "serviceAccount:${var.nexo_runner_broker_service_account}"
}

resource "google_project_iam_member" "runner_broker_vertex" {
  count   = local.manage_runner_broker_identity ? 1 : 0
  project = local.project
  role    = "roles/aiplatform.user"
  member  = google_service_account.runner_broker[0].member
}

moved {
  from = google_project_iam_member.runner_broker_vertex
  to   = google_project_iam_member.runner_broker_vertex[0]
}

resource "google_project_iam_member" "runner_connect" {
  count   = var.nexo_runner_image == null ? 0 : 1
  project = local.project
  role    = "roles/container.clusterViewer"
  member  = google_service_account.nexo["api"].member
  condition {
    title      = "nexo_agente_runner_cluster_only"
    expression = "resource.type == 'container.googleapis.com/Cluster' && resource.name.endsWith('/locations/europe-west1/clusters/nexo-autopilot')"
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
  name     = google_cloud_tasks_queue.runner.name
  location = google_cloud_tasks_queue.runner.location
  role     = "roles/cloudtasks.enqueuer"
  member   = google_service_account.nexo["api"].member
}

resource "google_cloud_scheduler_job" "runner_heartbeat" {
  count            = var.nexo_engine == "runner" ? 1 : 0
  name             = "nexo-agente-runner-heartbeat"
  region           = local.region
  schedule         = "*/5 * * * *"
  attempt_deadline = "360s"

  http_target {
    uri         = "${google_cloud_run_v2_service.callbacks.uri}/internal/runner/heartbeat-sweep"
    http_method = "POST"
    oidc_token {
      service_account_email = google_service_account.scheduler.email
      audience              = google_cloud_run_v2_service.callbacks.uri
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
  database    = "nexo"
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
  for_each   = toset(["attentionSweepAt", "deleteSeq"])
  project    = local.project
  database   = "nexo"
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
  database   = "nexo"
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
