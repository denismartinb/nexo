variable "nexo_workspace_image" {
  type    = string
  default = null
  validation {
    condition     = var.nexo_workspace_image == null || can(regex("^${var.region}-docker[.]pkg[.]dev/${var.project}/nexo-agente/nexo-workspace@sha256:[a-f0-9]{64}$", var.nexo_workspace_image))
    error_message = "El workspace requiere el digest de su imagen privada de Nexo."
  }
}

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

variable "nexo_browser" {
  type = object({
    image           = string
    private_ip      = string
    tls_secret      = string
    hosts           = set(string)
    forms           = optional(set(string), [])
    project_preview = optional(bool, false)
  })
  default = null
  validation {
    condition     = var.nexo_browser == null ? true : can(regex("^${var.region}-docker[.]pkg[.]dev/${var.project}/nexo-agente/nexo-browser-worker@sha256:[a-f0-9]{64}$", var.nexo_browser.image))
    error_message = "Usa el digest de la imagen del navegador en el repositorio de Nexo Agente."
  }
}
