data "google_project" "nexo" {
  project_id = local.project
}

locals {
  automation_service_url = "https://nexo-callbacks-${data.google_project.nexo.number}.${local.region}.run.app"
  legacy_task_audience   = "https://nexo-api-${data.google_project.nexo.number}.${local.region}.run.app"
  automation_queue_name  = "nexo-automations"
  automation_env = {
    NEXO_SERVICE_URL   = local.automation_service_url
    NEXO_TASK_QUEUE    = "projects/${local.project}/locations/${local.region}/queues/${local.automation_queue_name}"
    NEXO_MISSION_QUEUE = google_cloud_tasks_queue.missions.id
    NEXO_TASK_INVOKER  = google_service_account.automation.email
    NEXO_WEBHOOK_TOPIC = google_pubsub_topic.automation_events.id
  }
}

resource "google_project_service" "cloud_tasks" {
  project            = local.project
  service            = "cloudtasks.googleapis.com"
  disable_on_destroy = false
}

resource "google_project_service" "gmail" {
  project            = local.project
  service            = "gmail.googleapis.com"
  disable_on_destroy = false
}

resource "google_secret_manager_secret" "email_sender" {
  secret_id = "nexo-email-sender"
  replication {
    user_managed {
      replicas {
        location = local.region
      }
    }
  }
}

resource "google_secret_manager_secret_iam_member" "email_sender" {
  secret_id = google_secret_manager_secret.email_sender.id
  role      = "roles/secretmanager.secretAccessor"
  member    = google_service_account.nexo["api"].member
}

resource "google_cloud_tasks_queue" "automations" {
  name     = local.automation_queue_name
  location = local.region
  rate_limits {
    max_dispatches_per_second = 2
    max_concurrent_dispatches = 3
  }
  retry_config {
    max_attempts       = 6
    max_retry_duration = "600s"
    min_backoff        = "5s"
    max_backoff        = "60s"
  }
  http_target {
    uri_override {
      host                      = trimprefix(local.automation_service_url, "https://")
      scheme                    = "HTTPS"
      uri_override_enforce_mode = "ALWAYS"
    }
    oidc_token {
      service_account_email = google_service_account.automation.email
      audience              = local.automation_service_url
    }
  }
  depends_on = [google_project_service.cloud_tasks, google_cloud_run_v2_service_iam_member.callbacks_invoker]
}

resource "google_cloud_tasks_queue" "missions" {
  name     = "nexo-missions"
  location = local.region
  rate_limits {
    max_dispatches_per_second = 4
    max_concurrent_dispatches = 4
  }
  retry_config {
    max_attempts       = 5
    max_retry_duration = "900s"
    min_backoff        = "5s"
    max_backoff        = "60s"
  }
  depends_on = [google_project_service.cloud_tasks]
}

resource "google_cloud_tasks_queue_iam_member" "mission_enqueue" {
  name     = google_cloud_tasks_queue.missions.name
  location = google_cloud_tasks_queue.missions.location
  role     = "roles/cloudtasks.enqueuer"
  member   = google_service_account.nexo["api"].member
}

resource "google_service_account" "automation" {
  account_id   = "nexo-automation"
  display_name = "Nexo · Entrega de Cloud Tasks y Pub/Sub"
}

resource "google_cloud_tasks_queue_iam_member" "automation_enqueue" {
  name     = google_cloud_tasks_queue.automations.name
  location = google_cloud_tasks_queue.automations.location
  role     = "roles/cloudtasks.enqueuer"
  member   = google_service_account.nexo["api"].member
}

resource "google_service_account_iam_member" "automation_act_as" {
  service_account_id = google_service_account.automation.name
  role               = "roles/iam.serviceAccountUser"
  member             = google_service_account.nexo["api"].member
}

resource "google_cloud_run_v2_service_iam_member" "automation_invoke" {
  name     = google_cloud_run_v2_service.api.name
  location = local.region
  role     = "roles/run.invoker"
  member   = google_service_account.automation.member
}

resource "google_pubsub_topic" "automation_events" {
  name = "nexo-automation-events"
  message_storage_policy {
    allowed_persistence_regions = [local.region]
    enforce_in_transit          = true
  }
}

resource "google_pubsub_topic_iam_member" "automation_publish" {
  topic  = google_pubsub_topic.automation_events.name
  role   = "roles/pubsub.publisher"
  member = google_service_account.nexo["api"].member
}

resource "google_service_account_iam_member" "automation_push_token" {
  service_account_id = google_service_account.automation.name
  role               = "roles/iam.serviceAccountTokenCreator"
  member             = "serviceAccount:service-${data.google_project.nexo.number}@gcp-sa-pubsub.iam.gserviceaccount.com"
}

resource "google_pubsub_subscription" "automation_push" {
  name  = "nexo-automation-events-push"
  topic = google_pubsub_topic.automation_events.id
  push_config {
    push_endpoint = "${google_cloud_run_v2_service.callbacks.uri}/internal/automation/pubsub"
    oidc_token {
      service_account_email = google_service_account.automation.email
      audience              = google_cloud_run_v2_service.callbacks.uri
    }
  }
  ack_deadline_seconds = 30
  expiration_policy {
    ttl = ""
  }
  depends_on = [google_cloud_run_v2_service_iam_member.callbacks_invoker, google_service_account_iam_member.automation_push_token]
}

resource "google_cloud_scheduler_job" "automations" {
  name             = "nexo-automations"
  region           = local.region
  schedule         = "* * * * *"
  attempt_deadline = "30s"
  http_target {
    uri         = "${google_cloud_run_v2_service.callbacks.uri}/internal/automation/tick"
    http_method = "POST"
    oidc_token {
      service_account_email = google_service_account.scheduler.email
      audience              = google_cloud_run_v2_service.callbacks.uri
    }
  }
  depends_on = [
    google_cloud_run_v2_service_iam_member.callbacks_invoker,
    google_cloud_tasks_queue_iam_member.automation_enqueue,
    google_service_account_iam_member.automation_act_as,
  ]
}
