module "callbacks" {
  source          = "./modules/api"
  name            = "nexo-agente-callbacks"
  region          = var.region
  audience        = local.automation_service_url
  iap             = false
  service_account = google_service_account.callbacks.email
  vpc             = local.vpc_access
  image           = var.nexo_api_image
  environment = merge(local.automation_env, local.usage_env, local.runner_env, local.project_storage_env, local.claude_env, local.workspace_env, {
    GOOGLE_CLOUD_PROJECT    = var.project
    NEXO_FIRESTORE_DATABASE = local.live_database
    NEXO_COLLECTION_PREFIX  = "agente_"
    NEXO_OUTPUT_BUCKET      = google_storage_bucket.agente_outputs.name
    NEXO_ENTRYPOINT         = "callbacks"
    NEXO_OWNER_IAP_AUDIENCE = local.owner_iap_audience
  })
  secret_environment = local.approval_env
  depends_on = [
    google_project_service.api["run.googleapis.com"],
    google_project_iam_member.callbacks_firestore,
    google_project_iam_member.callbacks_vertex,
    google_project_iam_member.callbacks_trace,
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
  }
  name     = module.callbacks.name
  location = local.region
  role     = "roles/run.invoker"
  member   = each.value
}

output "callbacks_url" {
  value = module.callbacks.url
}

output "callbacks_service_account_unique_id" {
  value = google_service_account.callbacks.unique_id
}
