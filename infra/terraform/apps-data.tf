# P22 · Nexo Data: backend gestionado para las apps publicadas en subdominio propio.
# La pasarela pública sirve `/api/` en el origen de cada app (sesión firmada con `apps_session_secret`) y avisa a la API
# interna (callbacks) de correos pendientes y clasificaciones. La API relee del almacén qué se envía y a quién, entrega
# con el remitente de Nexo y clasifica con tope mensual por app. El barrido horario lanza las tareas programadas y
# purga lo caducado (no hay política TTL: las colecciones de cada app tienen nombre propio).
# Sin `apps_session_secret`, nada de esto existe y las apps publicadas no tienen `/api/`.

variable "apps_session_secret" {
  type        = string
  default     = null
  description = "Secreto de Secret Manager con la clave de sesión de Nexo Data (32 bytes o más). Requiere sites_domain."
}

locals {
  apps_data = var.apps_session_secret != null && contains(tolist(local.project_gateways), "public")
}

resource "google_secret_manager_secret_iam_member" "apps_session" {
  count     = local.apps_data ? 1 : 0
  secret_id = var.apps_session_secret
  role      = "roles/secretmanager.secretAccessor"
  member    = google_service_account.project_gateway["public"].member
}

# La pasarela pública solo puede llamar a la API interna con su identidad; la API no acepta destinatario ni texto de ella.
resource "google_cloud_run_v2_service_iam_member" "apps_gateway_callbacks" {
  count    = local.apps_data ? 1 : 0
  name     = module.callbacks.name
  location = local.region
  role     = "roles/run.invoker"
  member   = google_service_account.project_gateway["public"].member
}

resource "google_cloud_scheduler_job" "apps_sweep" {
  count            = local.apps_data ? 1 : 0
  name             = "nexo-agente-apps-sweep"
  region           = local.region
  schedule         = "7 * * * *"
  time_zone        = "Europe/Madrid"
  attempt_deadline = "300s"

  http_target {
    uri         = "${module.callbacks.url}/internal/apps/sweep"
    http_method = "POST"
    oidc_token {
      service_account_email = google_service_account.scheduler.email
      audience              = module.callbacks.url
    }
  }
  depends_on = [google_cloud_run_v2_service_iam_member.callbacks_invoker]
}
