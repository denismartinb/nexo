resource "google_cloud_run_v2_service" "callbacks" {
  name                = "nexo-callbacks"
  location            = local.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  custom_audiences    = [local.automation_service_url]
  deletion_protection = true

  template {
    service_account                  = google_service_account.callbacks.email
    timeout                          = "370s"
    max_instance_request_concurrency = 12
    scaling {
      min_instance_count = 1
      max_instance_count = 2
    }
    containers {
      image = var.nexo_api_image
      env {
        name = "NEXO_APPROVAL_HMAC_KEY"
        value_source {
          secret_key_ref {
            secret  = google_secret_manager_secret.agente_security["approvals-hmac"].secret_id
            version = var.nexo_agente_approval_key_version
          }
        }
      }
      dynamic "env" {
        for_each = merge(local.automation_env, {
          GOOGLE_CLOUD_PROJECT = local.project
          NEXO_ENTRYPOINT      = "callbacks"
        })
        content {
          name  = env.key
          value = env.value
        }
      }
      resources {
        limits   = { cpu = "1", memory = "512Mi" }
        cpu_idle = true
      }
    }
  }

  depends_on = [
    google_project_iam_member.callbacks_firestore,
    google_project_iam_member.callbacks_vertex,
    google_secret_manager_secret_iam_member.callbacks_approval_key,
    google_storage_bucket_iam_member.callbacks_outputs,
    google_service_account_iam_member.callbacks_task_identity,
    google_pubsub_topic_iam_member.callbacks_publish,
  ]
}

resource "google_cloud_run_v2_service_iam_member" "callbacks_invoker" {
  for_each = {
    automation = google_service_account.automation.member
    scheduler  = google_service_account.scheduler.member
    deployer   = "serviceAccount:nexo-deployer@${local.project}.iam.gserviceaccount.com"
  }
  name     = google_cloud_run_v2_service.callbacks.name
  location = local.region
  role     = "roles/run.invoker"
  member   = each.value
}

output "callbacks_url" {
  value = google_cloud_run_v2_service.callbacks.uri
}
