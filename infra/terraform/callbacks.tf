resource "google_cloud_run_v2_service" "callbacks" {
  name                = "nexo-callbacks"
  location            = local.region
  ingress             = "INGRESS_TRAFFIC_ALL"
  custom_audiences    = [local.automation_service_url]
  deletion_protection = true

  template {
    service_account                  = google_service_account.nexo["api"].email
    timeout                          = "370s"
    max_instance_request_concurrency = 12
    scaling {
      min_instance_count = 1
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
      dynamic "env" {
        for_each = merge(local.automation_env, {
          GOOGLE_CLOUD_PROJECT    = local.project
          NEXO_ENTRYPOINT         = "callbacks"
          NEXO_OWNER_IAP_AUDIENCE = local.owner_iap_audience
          }, local.claude_env, local.browser_env, local.workspace_env, local.runner_env, {
          NEXO_RUNNER_ARTIFACT_BUCKET = google_storage_bucket.agente_outputs.name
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

  depends_on = [google_project_iam_member.firestore_nexo, google_project_iam_member.runtime["api-vertex"]]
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
