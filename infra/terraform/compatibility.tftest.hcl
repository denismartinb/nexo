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

  override_resource {
    target          = google_service_account.nexo["api"]
    override_during = plan
    values = {
      name   = "projects/test-nexo/serviceAccounts/nexo-agente-api@test-nexo.iam.gserviceaccount.com"
      member = "serviceAccount:nexo-agente-api@test-nexo.iam.gserviceaccount.com"
    }
  }

  assert {
    condition = (
      local.runner_env.NEXO_ENGINE == "legacy" &&
      length(google_service_account.runner_broker) == 0 &&
      length(google_project_iam_member.runner_broker_vertex) == 0 &&
      google_service_account_iam_member.runner_broker_identity.service_account_id == google_service_account.nexo["api"].name &&
      google_cloud_run_v2_service_iam_member.runner_broker_callbacks.member == google_service_account.nexo["api"].member &&
      google_cloud_run_v2_service_iam_member.runner_broker_callbacks.name == "nexo-agente-callbacks"
    )
    error_message = "El broker debe reutilizar la SA API sin activar Runner ni apuntar a callbacks compartidos."
  }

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

run "dedicated_broker_identity" {
  command = plan

  variables {
    nexo_runner_broker_service_account = "nexo-agente-broker@test-nexo.iam.gserviceaccount.com"
  }

  assert {
    condition = (
      google_service_account.runner_broker[0].account_id == "nexo-agente-broker" &&
      length(google_project_iam_member.runner_broker_vertex) == 1
    )
    error_message = "La opción explícita conserva la cuenta dedicada y su binding Vertex."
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

run "existing_workspace_cluster" {
  command = plan

  variables {
    nexo_workspace_image   = "europe-west1-docker.pkg.dev/test-nexo/nexo/nexo-workspace@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    nexo_workspace_cluster = { name = "nexo-autopilot", endpoint = "cluster.europe-west1.gke.goog" }
    nexo_private_vpc       = { network = "existing-network", subnetwork = "existing-subnet" }
  }

  assert {
    condition = (
      local.workspace_env.NEXO_WORKSPACE_ENDPOINT == "cluster.europe-west1.gke.goog" &&
      local.workspace_env.NEXO_WORKSPACE_NAMESPACE == "nexo-agente-workspace" &&
      local.workspace_env.NEXO_WORKSPACE_BUCKET == "nexo-artifacts-test-nexo" &&
      local.vpc_access.subnetwork == "existing-subnet" &&
      length(google_project_iam_member.workspace_connect) == 2 &&
      length(google_storage_bucket_iam_member.workspace_outputs) == 2 &&
      alltrue([for binding in google_storage_bucket_iam_member.workspace_outputs :
        binding.role == "roles/storage.objectUser" &&
        binding.condition[0].expression == "resource.name.startsWith('projects/_/buckets/nexo-artifacts-test-nexo/objects/workspaces/') || resource.name.startsWith('projects/_/buckets/nexo-artifacts-test-nexo/objects/sites/')"
      ]) &&
      length(google_storage_bucket_iam_member.workspace_cleanup_list) == 1 &&
      google_storage_bucket_iam_member.workspace_cleanup_list["api"].condition[0].expression == "resource.name == 'projects/_/buckets/nexo-artifacts-test-nexo'"
    )
    error_message = "Usa el plano privado existente y conserva el bucket histórico para ambas identidades."
  }
}

run "apps_data" {
  command = plan

  variables {
    project_gateway_image          = "europe-west1-docker.pkg.dev/test-nexo/nexo-agente/nexo-projects@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    project_app_origin             = "https://nexo.example.com"
    project_preview_signing_secret = "nexo-agente-preview-signing"
    sites_domain                   = "apps.example.com"
    sites_captcha_secret           = "nexo-agente-sites-captcha"
    project_notifications_url      = "https://callbacks.example.com/internal/projects/notify"
    apps_session_secret            = "nexo-agente-apps-session"
  }

  assert {
    condition = (
      length(google_cloud_scheduler_job.apps_sweep) == 1 &&
      google_cloud_scheduler_job.apps_sweep[0].schedule == "7 * * * *" &&
      length(google_cloud_run_v2_service_iam_member.apps_gateway_callbacks) == 1 &&
      google_secret_manager_secret_iam_member.apps_session[0].secret_id == "nexo-agente-apps-session"
    )
    error_message = "Con clave de sesión, Nexo Data tiene barrido horario, invocación de la API interna y acceso solo a su secreto."
  }

  assert {
    condition     = contains([for env in google_cloud_run_v2_service.project_gateway["public"].template[0].containers[0].env : env.name], "NEXO_APPS_SESSION_SECRET")
    error_message = "La pasarela pública recibe la clave de sesión de Nexo Data."
  }

  assert {
    condition     = !contains([for env in google_cloud_run_v2_service.project_gateway["preview"].template[0].containers[0].env : env.name], "NEXO_APPS_SESSION_SECRET")
    error_message = "La vista previa nunca recibe la clave de Nexo Data."
  }
}

run "apps_data_off" {
  command = plan

  variables {
    project_gateway_image          = "europe-west1-docker.pkg.dev/test-nexo/nexo-agente/nexo-projects@sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    project_app_origin             = "https://nexo.example.com"
    project_preview_signing_secret = "nexo-agente-preview-signing"
    sites_domain                   = "apps.example.com"
    sites_captcha_secret           = "nexo-agente-sites-captcha"
    project_notifications_url      = "https://callbacks.example.com/internal/projects/notify"
  }

  assert {
    condition = (
      length(google_cloud_scheduler_job.apps_sweep) == 0 &&
      length(google_cloud_run_v2_service_iam_member.apps_gateway_callbacks) == 0 &&
      !contains([for env in google_cloud_run_v2_service.project_gateway["public"].template[0].containers[0].env : env.name], "NEXO_APPS_SESSION_SECRET")
    )
    error_message = "Sin clave de sesión no hay Nexo Data."
  }
}
