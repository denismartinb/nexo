variable "nexo_api_image" {
  type        = string
  nullable    = false
  description = "Imagen por digest en el repositorio nexo."

  validation {
    condition     = can(regex("^${var.region}-docker[.]pkg[.]dev/${var.project}/nexo-agente/nexo-api@sha256:[a-f0-9]{64}$", var.nexo_api_image))
    error_message = "Usa el digest de la imagen nexo-api en el Artifact Registry de Nexo."
  }
}

variable "nexo_private_vpc" {
  type    = object({ network = string, subnetwork = string })
  default = null
}

resource "google_project_iam_member" "firestore_nexo" {
  for_each = toset(["api", "orchestrator"])
  project  = local.project
  role     = "roles/datastore.user"
  member   = google_service_account.nexo[each.key].member

  condition {
    title       = "nexo_named_database_only"
    description = "Permitir acceso únicamente a la base de Nexo."
    expression  = "resource.name == 'projects/${local.project}/databases/${local.live_database}'"
  }
}

locals {
  live_database = "nexo"
  vpc_access = var.nexo_private_vpc != null ? var.nexo_private_vpc : var.nexo_claude_url == null && var.nexo_browser_endpoint == null ? null : {
    network    = google_compute_network.nexo.name
    subnetwork = google_compute_subnetwork.nexo.name
  }

  usage_env = {
    NEXO_OPUS_INPUT_MICROS_PER_TOKEN  = tostring(var.nexo_opus_input_micros_per_token)
    NEXO_OPUS_OUTPUT_MICROS_PER_TOKEN = tostring(var.nexo_opus_output_micros_per_token)
    NEXO_VERTEX_RATES                 = jsonencode(var.nexo_vertex_rates)
  }

  runtime_env = merge(local.automation_env, local.claude_env, local.browser_env, local.workspace_env, local.usage_env, local.runner_env, local.project_env, {
    GOOGLE_CLOUD_PROJECT        = var.project
    NEXO_FIRESTORE_DATABASE     = local.live_database
    NEXO_COLLECTION_PREFIX      = "agente_"
    NEXO_OWNER_IAP_AUDIENCE     = local.owner_iap_audience
    NEXO_ALLOWED_EMAILS         = join(",", sort(tolist(local.web_emails)))
    NEXO_OUTPUT_BUCKET          = google_storage_bucket.agente_outputs.name
    NEXO_BROWSER_CAPTURE_BUCKET = module.data.browser_captures_bucket
  })
}

module "api" {
  source          = "./modules/api"
  name            = "nexo-agente"
  region          = var.region
  audience        = local.legacy_task_audience
  iap             = true
  service_account = google_service_account.nexo["api"].email
  vpc             = local.vpc_access
  image           = var.nexo_api_image
  environment = merge(local.runtime_env, {
    NEXO_ENTRYPOINT   = "web"
    NEXO_AUTH_MODE    = "iap"
    NEXO_EMAIL_SECRET = google_secret_manager_secret.email_sender.id
  })
  secret_environment = merge(local.approval_env, local.preview_secret_env)
  depends_on = [
    google_project_service.api["run.googleapis.com"],
    google_project_iam_member.firestore_nexo,
    google_project_iam_member.runtime["api-vertex"],
    google_secret_manager_secret_iam_member.email_sender,
    google_secret_manager_secret_iam_member.agente_web_keys,
    google_secret_manager_secret_iam_member.project_preview_api,
  ]
}

variable "nexo_opus_input_micros_per_token" {
  type    = number
  default = 0
}

variable "nexo_opus_output_micros_per_token" {
  type    = number
  default = 0
}

variable "nexo_vertex_rates" {
  description = "Tarifa de cada modelo en micro-USD por token."
  type        = map(object({ input = number, output = number }))
  default     = {}
}


resource "google_service_account" "scheduler" {
  account_id   = "nexo-agente-scheduler"
  display_name = "Nexo · Recuperación de misiones"
}

resource "google_cloud_scheduler_job" "recovery" {
  name             = "nexo-agente-recovery"
  region           = local.region
  schedule         = "* * * * *"
  attempt_deadline = "360s"

  http_target {
    uri         = "${module.callbacks.url}/internal/tick"
    http_method = "POST"
    oidc_token {
      service_account_email = google_service_account.scheduler.email
      audience              = module.callbacks.url
    }
  }

  depends_on = [google_cloud_run_v2_service_iam_member.callbacks_invoker]
}

output "api_url" {
  value = module.api.url
}
