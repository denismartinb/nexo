variable "nexo_browser_endpoint" {
  type = object({
    private_ip = string
    ca_pem     = string
  })
  default = null
}

variable "nexo_claude_url" {
  type    = string
  default = null
  validation {
    condition     = var.nexo_claude_url == null ? true : can(regex("^https://[^/?#@]+:8443$", var.nexo_claude_url))
    error_message = "La URL del worker debe usar HTTPS en :8443."
  }
}

variable "nexo_enable_claude_codes" {
  type    = bool
  default = false
}

variable "nexo_claude_ca_pem" {
  type    = string
  default = ""
}

variable "nexo_claude_private_ip" {
  type    = string
  default = null
}

variable "nexo_claude_monthly_fallback_cents" {
  type    = number
  default = 0
  validation {
    condition     = var.nexo_claude_monthly_fallback_cents >= 0 && var.nexo_claude_monthly_fallback_cents == floor(var.nexo_claude_monthly_fallback_cents)
    error_message = "El presupuesto mensual debe expresarse en céntimos USD enteros."
  }
}

variable "nexo_api_image" {
  type        = string
  nullable    = false
  description = "Imagen por digest en el repositorio nexo."

  validation {
    condition     = can(regex("^${var.region}-docker[.]pkg[.]dev/${var.project}/nexo-agente/nexo-api@sha256:[a-f0-9]{64}$", var.nexo_api_image))
    error_message = "Usa el digest de la imagen nexo-api en el Artifact Registry de Nexo."
  }
}

variable "project" { type = string }

variable "region" { type = string }

variable "domain" { type = string }

variable "owner_emails" {
  type = set(string)
  validation {
    condition     = length(var.owner_emails) > 0 && alltrue([for email in var.owner_emails : can(regex("^[^,@ ]+@[^,@ ]+[.][^,@ ]+$", email))])
    error_message = "Configura al menos un correo válido para IAP."
  }
}

variable "nexo_workspace_image" {
  type    = string
  default = null
  validation {
    condition     = var.nexo_workspace_image == null || can(regex("^${var.region}-docker[.]pkg[.]dev/${var.project}/(nexo|nexo-agente)/nexo-workspace@sha256:[a-f0-9]{64}$", var.nexo_workspace_image))
    error_message = "El workspace requiere el digest de su imagen privada de Nexo."
  }
}

variable "nexo_workspace_cluster" {
  type    = object({ name = string, endpoint = string })
  default = null
}

variable "nexo_workspace_namespace" {
  type    = string
  default = "nexo-agente-workspace"
}

variable "nexo_private_vpc" {
  type    = object({ network = string, subnetwork = string })
  default = null
}

variable "nexo_project_delivery" {
  type    = bool
  default = false
}
