variable "nexo_claude_image" {
  type    = string
  default = null
  validation {
    condition     = var.nexo_claude_image == null ? true : can(regex("^${var.region}-docker[.]pkg[.]dev/${var.project}/nexo-agente/nexo-claude-worker@sha256:[a-f0-9]{64}$", var.nexo_claude_image))
    error_message = "Usa un digest del worker en Artifact Registry de Nexo."
  }
}

variable "nexo_claude_tls_secret" {
  type    = string
  default = null
}

variable "nexo_enable_claude_codes" {
  type    = bool
  default = false
}

variable "nexo_claude_private_ip" {
  type    = string
  default = null
}

module "runner" {
  source                   = "../modules/runner"
  namespace                = kubernetes_namespace_v1.nexo.metadata[0].name
  runner_service_account   = kubernetes_service_account_v1.claude.metadata[0].name
  project                  = var.project
  region                   = var.region
  nexo_claude_image        = var.nexo_claude_image
  nexo_claude_tls_secret   = var.nexo_claude_tls_secret
  nexo_enable_claude_codes = var.nexo_enable_claude_codes
  nexo_claude_private_ip   = var.nexo_claude_private_ip
}
