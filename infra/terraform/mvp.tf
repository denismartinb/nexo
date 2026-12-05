variable "nexo_api_image" {
  type        = string
  nullable    = false
  description = "Imagen por digest en el repositorio nexo."

  validation {
    condition     = can(regex("^europe-west1-docker[.]pkg[.]dev/mov-dev19/nexo/nexo-api@sha256:[a-f0-9]{64}$", var.nexo_api_image))
    error_message = "Usa el digest de la imagen nexo-api en el Artifact Registry de Nexo."
  }
}

resource "google_project_iam_member" "firestore_nexo" {
  for_each = toset(["api", "orchestrator"])
  project  = local.project
  role     = "roles/datastore.user"
  member   = google_service_account.nexo[each.key].member

  condition {
    title       = "nexo_named_database_only"
    description = "Permitir acceso únicamente a la base de Nexo."
    expression  = "resource.name == 'projects/${local.project}/databases/nexo'"
  }
}

resource "google_cloud_run_v2_service" "api" {
  name                = "nexo-api"
  location            = local.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  custom_audiences    = [local.automation_service_url]
  deletion_protection = true

  template {
    service_account                  = google_service_account.nexo["api"].email
    timeout                          = "110s"
    max_instance_request_concurrency = 12
    scaling {
      max_instance_count = 2
    }
    dynamic "vpc_access" {
      for_each = var.nexo_claude_url == null && var.nexo_browser_endpoint == null ? [] : [1]
      content {
        egress = "PRIVATE_RANGES_ONLY"
        network_interfaces {
          network    = google_compute_network.nexo.name
          subnetwork = google_compute_subnetwork.nexo.name
        }
      }
    }
    containers {
      image = var.nexo_api_image
      env {
        name  = "GOOGLE_CLOUD_PROJECT"
        value = local.project
      }
      env {
        name  = "NEXO_SERVICE_URL"
        value = local.automation_service_url
      }
      env {
        name  = "NEXO_TASK_QUEUE"
        value = "projects/${local.project}/locations/${local.region}/queues/${google_cloud_tasks_queue.automations.name}"
      }
      env {
        name  = "NEXO_TASK_INVOKER"
        value = google_service_account.automation.email
      }
      env {
        name  = "NEXO_WEBHOOK_TOPIC"
        value = google_pubsub_topic.automation_events.id
      }
      env {
        name  = "NEXO_EMAIL_SECRET"
        value = google_secret_manager_secret.email_sender.id
      }
      dynamic "env" {
        for_each = var.nexo_claude_url == null ? {} : {
          NEXO_CLAUDE_URL                    = var.nexo_claude_url
          NEXO_CLAUDE_CA_PEM                 = var.nexo_claude_ca_pem
          NEXO_CLAUDE_AUDIENCE               = "nexo-claude-worker"
          NEXO_ENABLE_CLAUDE_CODES           = tostring(var.nexo_enable_claude_codes)
          NEXO_CLAUDE_MONTHLY_FALLBACK_CENTS = tostring(var.nexo_claude_monthly_fallback_cents)
        }
        content {
          name  = env.key
          value = env.value
        }
      }
      dynamic "env" {
        for_each = var.nexo_browser_endpoint == null ? {} : {
          NEXO_BROWSER_URL    = "https://${google_compute_address.browser_worker[0].address}:8443"
          NEXO_BROWSER_CA_PEM = var.nexo_browser_endpoint.ca_pem
        }
        content {
          name  = env.key
          value = env.value
        }
      }
      env {
        name  = "NEXO_OWNER_IAP_AUDIENCE"
        value = var.nexo_owner_iap_audience
      }
      resources {
        limits   = { cpu = "1", memory = "512Mi" }
        cpu_idle = true
      }
    }
  }

  depends_on = [google_project_iam_member.firestore_nexo, google_project_iam_member.runtime["api-vertex"], google_secret_manager_secret_iam_member.email_sender]
  lifecycle {
    precondition {
      condition     = !var.nexo_enable_claude_codes || (var.nexo_claude_url != null && var.nexo_owner_iap_audience != "")
      error_message = "Los códigos reales requieren una audiencia IAP verificada y un worker privado."
    }
  }
}

resource "google_service_account" "scheduler" {
  account_id   = "nexo-scheduler"
  display_name = "Nexo · Recuperación de misiones"
}

resource "google_cloud_run_v2_service_iam_member" "invite" {
  for_each = toset(["scheduler", "deployer"])
  project  = local.project
  location = local.region
  name     = google_cloud_run_v2_service.api.name
  role     = "roles/run.invoker"
  member   = each.key == "scheduler" ? google_service_account.scheduler.member : "serviceAccount:nexo-deployer@${local.project}.iam.gserviceaccount.com"
}

resource "google_cloud_scheduler_job" "recovery" {
  name             = "nexo-recovery"
  region           = local.region
  schedule         = "* * * * *"
  attempt_deadline = "100s"

  http_target {
    uri         = "${google_cloud_run_v2_service.api.uri}/internal/tick"
    http_method = "POST"
    oidc_token {
      service_account_email = google_service_account.scheduler.email
      audience              = google_cloud_run_v2_service.api.uri
    }
  }

  depends_on = [google_cloud_run_v2_service_iam_member.invite]
}

output "api_url" {
  value = google_cloud_run_v2_service.api.uri
}
