variable "nexo_agente_web_service_account" {
  type        = string
  default     = null
  description = "Cuenta dedicada del servicio nexo-agente (no la cuenta del servicio nexo-api)."
  validation {
    condition     = var.nexo_agente_web_service_account == null || can(regex("^nexo-agente[-a-z0-9]*@mov-dev19[.]iam[.]gserviceaccount[.]com$", var.nexo_agente_web_service_account))
    error_message = "Usa una cuenta dedicada a nexo-agente en mov-dev19."
  }
}

variable "nexo_agente_approval_key_version" {
  type        = string
  default     = "1"
  description = "Versión numérica explícita de la clave HMAC de aprobaciones."
  validation {
    condition     = can(regex("^[1-9][0-9]*$", var.nexo_agente_approval_key_version))
    error_message = "Fija la misma versión numérica de la clave en web y callbacks."
  }
}

resource "google_service_account" "callbacks" {
  account_id   = "nexo-agente-callbacks"
  display_name = "Nexo · ejecución interna de callbacks"
}

resource "google_project_iam_member" "callbacks_firestore" {
  project = local.project
  role    = "roles/datastore.user"
  member  = google_service_account.callbacks.member
  condition {
    title      = "nexo_named_database_only"
    expression = "resource.name == 'projects/${local.project}/databases/${module.data.database}'"
  }
}

resource "google_project_iam_member" "callbacks_vertex" {
  project = local.project
  role    = "roles/aiplatform.user"
  member  = google_service_account.callbacks.member
}

resource "google_storage_bucket_iam_member" "callbacks_outputs" {
  bucket = google_storage_bucket.agente_outputs.name
  role   = "roles/storage.objectUser"
  member = google_service_account.callbacks.member
}

resource "google_cloud_tasks_queue_iam_member" "callbacks_enqueue" {
  for_each = {
    mission    = google_cloud_tasks_queue.missions.name
    automation = google_cloud_tasks_queue.automations.name
  }
  name     = each.value
  location = local.region
  role     = "roles/cloudtasks.enqueuer"
  member   = google_service_account.callbacks.member
}

resource "google_service_account_iam_member" "callbacks_task_identity" {
  service_account_id = google_service_account.automation.name
  role               = "roles/iam.serviceAccountUser"
  member             = google_service_account.callbacks.member
}

resource "google_pubsub_topic_iam_member" "callbacks_publish" {
  topic  = google_pubsub_topic.automation_events.name
  role   = "roles/pubsub.publisher"
  member = google_service_account.callbacks.member
}

resource "google_secret_manager_secret" "agente_security" {
  for_each  = toset(["approvals-hmac", "browser-hmac"])
  secret_id = "nexo-agente-${each.key}"
  replication {
    user_managed {
      replicas { location = local.region }
    }
  }
}

resource "google_secret_manager_secret_iam_member" "callbacks_approval_key" {
  secret_id = google_secret_manager_secret.agente_security["approvals-hmac"].id
  role      = "roles/secretmanager.secretAccessor"
  member    = google_service_account.callbacks.member
}

locals {
  approval_env = {
    NEXO_APPROVAL_HMAC_KEY = {
      secret  = google_secret_manager_secret.agente_security["approvals-hmac"].secret_id
      version = var.nexo_agente_approval_key_version
    }
  }
}

resource "google_secret_manager_secret_iam_member" "agente_web_keys" {
  for_each  = var.nexo_agente_web_service_account == null ? toset([]) : toset(["approvals-hmac", "browser-hmac"])
  secret_id = google_secret_manager_secret.agente_security[each.key].id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${var.nexo_agente_web_service_account}"
}
