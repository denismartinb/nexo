variable "nexo_browser_endpoint" {
  type = object({
    private_ip = string
    ca_pem     = string
  })
  default = null
}

resource "google_compute_address" "browser_worker" {
  count        = var.nexo_browser_endpoint == null ? 0 : 1
  name         = "nexo-agente-browser-private"
  address      = var.nexo_browser_endpoint.private_ip
  address_type = "INTERNAL"
  purpose      = "SHARED_LOADBALANCER_VIP"
  region       = local.region
  subnetwork   = google_compute_subnetwork.nexo.id
}

locals {
  browser_env = var.nexo_browser_endpoint == null ? {} : {
    NEXO_BROWSER_URL    = "https://${google_compute_address.browser_worker[0].address}:8443"
    NEXO_BROWSER_CA_PEM = var.nexo_browser_endpoint.ca_pem
  }
}
