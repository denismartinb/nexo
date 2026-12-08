terraform {
  required_version = "~> 1.13"
  backend "gcs" { prefix = "nexo-agente/dev/cluster" }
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

variable "nexo_runner_image" {
  type    = string
  default = null
}
variable "nexo_runner_callbacks_url" {
  type    = string
  default = null
}
variable "nexo_runner_broker_tls_secret" {
  type    = string
  default = null
}
variable "nexo_runner_broker_service_account" {
  type    = string
  default = null
}
variable "nexo_runner_claude_relay" {
  type = object({
    owner_uid = string
    url       = string
    audience  = string
    ca_secret = optional(string)
  })
  default = null
}
variable "callbacks_service_account_unique_id" {
  type    = string
  default = null
}

module "cluster" {
  source            = "../../../cluster"
  nexo_runner_image = var.nexo_runner_image
  # Reserva caliente de 8:00 a 23:00 (hora de Madrid), decisión de Denis del 8-dic-2026.
  nexo_runner_warm                    = {}
  nexo_runner_callbacks_url           = var.nexo_runner_callbacks_url
  nexo_runner_broker_tls_secret       = var.nexo_runner_broker_tls_secret
  callbacks_service_account_unique_id = var.callbacks_service_account_unique_id
  nexo_runner_broker_service_account  = var.nexo_runner_broker_service_account
  nexo_runner_claude_relay            = var.nexo_runner_claude_relay
  project                             = var.project
  region                              = var.region
  api_service_account_unique_id       = var.api_service_account_unique_id
  nexo_workspace_image                = var.nexo_workspace_image
  nexo_claude_image                   = var.nexo_claude_image
  nexo_claude_tls_secret              = var.nexo_claude_tls_secret
  nexo_enable_claude_codes            = var.nexo_enable_claude_codes
  nexo_claude_private_ip              = var.nexo_claude_private_ip
  nexo_browser                        = var.nexo_browser
}
