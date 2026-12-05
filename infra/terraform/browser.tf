variable "nexo_browser_endpoint" {
  type = object({
    private_ip = string
    ca_pem     = string
  })
  default = null
}

resource "google_compute_address" "browser_worker" {
  count        = var.nexo_browser_endpoint == null ? 0 : 1
  name         = "nexo-browser-private"
  address      = var.nexo_browser_endpoint.private_ip
  address_type = "INTERNAL"
  purpose      = "SHARED_LOADBALANCER_VIP"
  region       = local.region
  subnetwork   = google_compute_subnetwork.nexo.id
}
