terraform {
  required_version = "~> 1.13"
  backend "gcs" { prefix = "nexo-agente/prod/cluster" }
  required_providers {
    kubernetes = { source = "hashicorp/kubernetes", version = "2.38.0" }
  }
}

variable "cluster_dns_endpoint" { type = string }
variable "project" { type = string }
variable "region" { type = string }
variable "api_service_account_unique_id" { type = string }

provider "kubernetes" {
  host = "https://${var.cluster_dns_endpoint}"
}

module "cluster" {
  source                        = "../../../cluster"
  project                       = var.project
  region                        = var.region
  api_service_account_unique_id = var.api_service_account_unique_id
  nexo_workspace_image          = var.nexo_workspace_image
  nexo_claude_image             = var.nexo_claude_image
  nexo_claude_tls_secret        = var.nexo_claude_tls_secret
  nexo_enable_claude_codes      = var.nexo_enable_claude_codes
  nexo_claude_private_ip        = var.nexo_claude_private_ip
  nexo_browser                  = var.nexo_browser
}
