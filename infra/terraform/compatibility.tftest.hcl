mock_provider "google" {
  mock_data "google_project" {
    defaults = { number = "123456789012" }
  }
}

variables {
  environment          = "dev"
  project              = "test-nexo"
  region               = "europe-west1"
  domain               = "nexo.example.com"
  owner_emails         = ["owner@example.com"]
  alert_emails         = ["oncall@example.com"]
  daily_cost_limit_usd = 20
  nexo_api_image       = "europe-west1-docker.pkg.dev/test-nexo/nexo-agente/nexo-api@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
}

run "first_cut" {
  command = plan

  assert {
    condition = (
      local.runtime_env.NEXO_FIRESTORE_DATABASE == "nexo" &&
      local.runtime_env.NEXO_COLLECTION_PREFIX == "agente_" &&
      google_firestore_index.runner_heartbeat.database == "nexo"
    )
    error_message = "El corte debe conservar la base y el prefijo vivos."
  }

  assert {
    condition = (
      length(google_cloud_run_v2_service.project_gateway) == 0 &&
      length(google_compute_global_forwarding_rule.public_sites) == 0 &&
      length(google_cloud_scheduler_job.runner_heartbeat) == 0
    )
    error_message = "El corte por defecto no activa pasarelas, publicación ni barrido runner."
  }
}

run "private_preview" {
  command = plan

  variables {
    project_gateway_image          = "europe-west1-docker.pkg.dev/test-nexo/nexo-agente/nexo-projects@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    project_app_origin             = "https://nexo.example.com"
    project_preview_signing_secret = "nexo-agente-preview-signing"
  }

  assert {
    condition = (
      google_cloud_run_v2_service.project_gateway["preview"].iap_enabled &&
      !google_cloud_run_v2_service.project_gateway["preview"].invoker_iam_disabled &&
      length(google_cloud_run_v2_service.project_gateway) == 1 &&
      length(google_compute_global_forwarding_rule.public_sites) == 0
    )
    error_message = "Activar preview debe mantener IAP y no habilitar publicación."
  }

  assert {
    condition     = google_cloud_run_v2_service_iam_member.project_preview_iap[0].member == "serviceAccount:service-123456789012@gcp-sa-iap.iam.gserviceaccount.com"
    error_message = "Solo el agente de IAP recibe el binding de invocación del preview."
  }
}
