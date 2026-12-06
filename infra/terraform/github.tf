variable "environment" {
  type = string
  validation {
    condition     = contains(["dev", "prod"], var.environment)
    error_message = "Usa dev o prod."
  }
}

locals {
  github_workflows = merge({ deploy = "nexo-deploy.yml" }, var.environment == "dev" ? { eval = "nexo-evals.yml" } : {})
}

resource "google_iam_workload_identity_pool" "github" {
  workload_identity_pool_id = "nexo-agente-github-${var.environment}"
  display_name              = "Nexo Agente · GitHub"
  depends_on                = [google_project_service.api["iam.googleapis.com"], google_project_service.api["sts.googleapis.com"]]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "github"
  attribute_mapping = {
    "google.subject"     = "assertion.sub"
    "attribute.workflow" = "assertion.workflow_ref"
  }
  attribute_condition = "assertion.repository == 'denismartinb/nexo' && assertion.ref == 'refs/heads/main' && assertion.sub == 'repo:denismartinb/nexo:environment:${var.environment}'"
  oidc { issuer_uri = "https://token.actions.githubusercontent.com" }
}

resource "google_service_account" "github" {
  for_each   = local.github_workflows
  account_id = "nexo-agente-${each.key}-${var.environment}"
}

resource "google_service_account_iam_member" "github" {
  for_each           = local.github_workflows
  service_account_id = google_service_account.github[each.key].name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.workflow/denismartinb/nexo/.github/workflows/${each.value}@refs/heads/main"
}

resource "google_cloud_run_v2_service_iam_member" "github_deploy" {
  for_each   = toset(["nexo-agente", "nexo-agente-callbacks"])
  name       = each.key
  location   = var.region
  role       = "roles/run.developer"
  member     = google_service_account.github["deploy"].member
  depends_on = [module.api, module.callbacks]
}

resource "google_service_account_iam_member" "github_deploy_act_as" {
  service_account_id = google_service_account.nexo["api"].name
  role               = "roles/iam.serviceAccountUser"
  member             = google_service_account.github["deploy"].member
}

resource "google_artifact_registry_repository_iam_member" "github_deploy_pull" {
  repository = google_artifact_registry_repository.nexo.name
  location   = var.region
  role       = "roles/artifactregistry.reader"
  member     = google_service_account.github["deploy"].member
}

resource "google_cloud_run_v2_service_iam_member" "github_eval" {
  for_each   = var.environment == "dev" ? toset(["nexo-agente", "nexo-agente-callbacks"]) : toset([])
  name       = each.key
  location   = var.region
  role       = "roles/run.viewer"
  member     = google_service_account.github["eval"].member
  depends_on = [module.api, module.callbacks]
}

output "github_workload_identity_provider" {
  value = google_iam_workload_identity_pool_provider.github.name
}

output "github_service_accounts" {
  value = { for key, account in google_service_account.github : key => account.email }
}
