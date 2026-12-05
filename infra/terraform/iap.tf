variable "nexo_enable_iap" {
  type    = bool
  default = false
}

locals {
  owner_iap_audience = var.nexo_enable_iap ? "/projects/${data.google_project.nexo.number}/locations/${local.region}/services/nexo-api" : ""
}

resource "google_cloud_run_v2_service_iam_member" "iap_invoker" {
  count    = var.nexo_enable_iap ? 1 : 0
  name     = google_cloud_run_v2_service.api.name
  location = local.region
  role     = "roles/run.invoker"
  member   = "serviceAccount:service-${data.google_project.nexo.number}@gcp-sa-iap.iam.gserviceaccount.com"
}

resource "google_iap_web_cloud_run_service_iam_member" "owner" {
  count                  = var.nexo_enable_iap ? 1 : 0
  project                = local.project
  location               = local.region
  cloud_run_service_name = google_cloud_run_v2_service.api.name
  role                   = "roles/iap.httpsResourceAccessor"
  member                 = "user:denis.martinbarroso@telefonica.com"
}
