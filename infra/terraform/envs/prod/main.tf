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
variable "nexo_opus_input_micros_per_token" {
  type    = number
  default = 0
}
variable "nexo_opus_output_micros_per_token" {
  type    = number
  default = 0
}
variable "nexo_vertex_rates" {
  type    = map(object({ input = number, output = number }))
  default = {}
}

variable "nexo_engine" {
  type    = string
  default = "legacy"
}
variable "nexo_runner_image" {
  type    = string
  default = null
}
variable "nexo_runner_broker_service_account" {
  type    = string
  default = null
}
variable "nexo_runner_store_url" {
  type    = string
  default = null
}
variable "nexo_runner_proxy_ca" {
  type    = string
  default = null
}
variable "nexo_runner_npm_registry" {
  type    = string
  default = null
}
variable "project_gateway_image" {
  type    = string
  default = null
}
variable "project_app_origin" {
  type    = string
  default = null
}
variable "project_preview_signing_secret" {
  type    = string
  default = null
}
variable "sites_domain" {
  type    = string
  default = null
}
variable "sites_captcha_secret" {
  type    = string
  default = null
}
variable "project_notifications_url" {
  type    = string
  default = null
}
variable "apps_session_secret" {
  type    = string
  default = null
}

module "platform" {
  source                             = "../.."
  nexo_engine                        = var.nexo_engine
  nexo_runner_image                  = var.nexo_runner_image
  nexo_runner_broker_service_account = var.nexo_runner_broker_service_account
  nexo_runner_store_url              = var.nexo_runner_store_url
  nexo_runner_proxy_ca               = var.nexo_runner_proxy_ca
  nexo_runner_npm_registry           = var.nexo_runner_npm_registry
  project_gateway_image              = var.project_gateway_image
  project_app_origin                 = var.project_app_origin
  project_preview_signing_secret     = var.project_preview_signing_secret
  sites_domain                       = var.sites_domain
  sites_captcha_secret               = var.sites_captcha_secret
  project_notifications_url          = var.project_notifications_url
  apps_session_secret                = var.apps_session_secret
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
  nexo_workspace_cluster             = var.nexo_workspace_cluster
  nexo_workspace_namespace           = var.nexo_workspace_namespace
  nexo_private_vpc                   = var.nexo_private_vpc
  nexo_project_delivery              = var.nexo_project_delivery
  nexo_opus_input_micros_per_token   = var.nexo_opus_input_micros_per_token
  nexo_opus_output_micros_per_token  = var.nexo_opus_output_micros_per_token
  nexo_vertex_rates                  = var.nexo_vertex_rates
}

output "domain" { value = module.platform.domain }
output "api_url" { value = module.platform.api_url }
output "callbacks_url" { value = module.platform.callbacks_url }
output "callbacks_service_account_unique_id" { value = module.platform.callbacks_service_account_unique_id }
output "project_preview_origin" { value = module.platform.project_preview_origin }
output "sites_dns" { value = module.platform.sites_dns }
output "sites_bucket" { value = module.platform.sites_bucket }
output "cluster_dns_endpoint" { value = module.platform.cluster_dns_endpoint }
output "api_service_account" { value = module.platform.api_service_account }
output "api_service_account_unique_id" { value = module.platform.api_service_account_unique_id }
output "github_workload_identity_provider" { value = module.platform.github_workload_identity_provider }
output "github_service_accounts" { value = module.platform.github_service_accounts }
output "internal_status_url" { value = module.platform.internal_status_url }
output "browser_captures_bucket" { value = module.platform.browser_captures_bucket }
