locals {
  web_emails         = setunion(var.owner_emails, toset(var.environment == "dev" ? ["nexo-agente-eval-dev@${var.project}.iam.gserviceaccount.com"] : []))
  owner_iap_audience = "/projects/${data.google_project.nexo.number}/locations/${local.region}/services/nexo-agente"
}

resource "google_cloud_run_v2_service_iam_member" "iap_invoker" {
  name     = module.api.name
  location = local.region
  role     = "roles/run.invoker"
  member   = "serviceAccount:service-${data.google_project.nexo.number}@gcp-sa-iap.iam.gserviceaccount.com"
}

resource "google_iap_web_cloud_run_service_iam_member" "owner" {
  for_each               = local.web_emails
  project                = local.project
  location               = local.region
  cloud_run_service_name = module.api.name
  role                   = "roles/iap.httpsResourceAccessor"
  member                 = "${endswith(each.value, ".gserviceaccount.com") ? "serviceAccount" : "user"}:${each.value}"
  depends_on             = [google_service_account.github]
}
