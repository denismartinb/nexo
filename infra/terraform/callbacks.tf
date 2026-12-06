module "callbacks" {
  source          = "./modules/api"
  name            = "nexo-agente-callbacks"
  region          = var.region
  audience        = local.automation_service_url
  iap             = false
  service_account = google_service_account.nexo["api"].email
  vpc             = local.vpc_access
  image           = var.nexo_api_image
  environment     = merge(local.runtime_env, { NEXO_ENTRYPOINT = "callbacks" })
  depends_on      = [google_project_service.api["run.googleapis.com"], google_project_iam_member.firestore_nexo, google_project_iam_member.runtime["api-vertex"]]
}

resource "google_cloud_run_v2_service_iam_member" "callbacks_invoker" {
  for_each = {
    automation = google_service_account.automation.member
    scheduler  = google_service_account.scheduler.member
  }
  name     = module.callbacks.name
  location = local.region
  role     = "roles/run.invoker"
  member   = each.value
}

output "callbacks_url" {
  value = module.callbacks.url
}
