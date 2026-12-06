terraform {
  required_version = "~> 1.13"
  backend "gcs" { prefix = "nexo-agente/prod/platform" }
  required_providers {
    google = { source = "hashicorp/google", version = "7.25.0" }
  }
}

provider "google" {
  project        = var.project
  region         = var.region
  default_labels = { app = "nexo-agente", environment = "prod" }
}

variable "alert_emails" { type = set(string) }
variable "daily_cost_limit_usd" { type = number }

module "platform" {
  source                             = "../.."
  environment                        = "prod"
  alert_emails                       = var.alert_emails
  daily_cost_limit_usd               = var.daily_cost_limit_usd
  nexo_browser_endpoint              = var.nexo_browser_endpoint
  nexo_claude_url                    = var.nexo_claude_url
  nexo_enable_claude_codes           = var.nexo_enable_claude_codes
  nexo_claude_ca_pem                 = var.nexo_claude_ca_pem
  nexo_claude_private_ip             = var.nexo_claude_private_ip
  nexo_claude_monthly_fallback_cents = var.nexo_claude_monthly_fallback_cents
  nexo_api_image                     = var.nexo_api_image
  project                            = var.project
  region                             = var.region
  domain                             = var.domain
  owner_emails                       = var.owner_emails
  nexo_workspace_image               = var.nexo_workspace_image
  nexo_project_delivery              = var.nexo_project_delivery
}

output "domain" { value = module.platform.domain }
output "api_url" { value = module.platform.api_url }
output "callbacks_url" { value = module.platform.callbacks_url }
output "sites_bucket" { value = module.platform.sites_bucket }
output "cluster_dns_endpoint" { value = module.platform.cluster_dns_endpoint }
output "api_service_account" { value = module.platform.api_service_account }
output "api_service_account_unique_id" { value = module.platform.api_service_account_unique_id }
output "github_workload_identity_provider" { value = module.platform.github_workload_identity_provider }
output "github_service_accounts" { value = module.platform.github_service_accounts }
output "internal_status_url" { value = module.platform.internal_status_url }
output "browser_captures_bucket" { value = module.platform.browser_captures_bucket }
