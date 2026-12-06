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

module "browser" {
  source       = "../modules/browser"
  namespace    = kubernetes_namespace_v1.nexo.metadata[0].name
  project      = var.project
  region       = var.region
  nexo_browser = var.nexo_browser
}
