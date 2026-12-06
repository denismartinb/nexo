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
  validation {
    condition     = !var.nexo_enable_claude_codes || var.nexo_claude_url != null
    error_message = "Los códigos de Claude requieren un worker privado."
  }
}

locals {
  claude_env = var.nexo_claude_url == null ? {} : {
    NEXO_CLAUDE_URL                    = var.nexo_claude_url
    NEXO_CLAUDE_CA_PEM                 = var.nexo_claude_ca_pem
    NEXO_CLAUDE_AUDIENCE               = "nexo-claude-worker"
    NEXO_ENABLE_CLAUDE_CODES           = tostring(var.nexo_enable_claude_codes)
    NEXO_CLAUDE_MONTHLY_FALLBACK_CENTS = tostring(var.nexo_claude_monthly_fallback_cents)
  }
}

variable "nexo_claude_ca_pem" {
  type    = string
  default = ""
}

variable "nexo_claude_private_ip" {
  type    = string
  default = null
}

resource "google_compute_address" "claude_worker" {
  count        = var.nexo_claude_private_ip == null ? 0 : 1
  name         = "nexo-agente-claude-private"
  address      = var.nexo_claude_private_ip
  address_type = "INTERNAL"
  purpose      = "SHARED_LOADBALANCER_VIP"
  region       = local.region
  subnetwork   = google_compute_subnetwork.nexo.id
}

variable "nexo_claude_monthly_fallback_cents" {
  type    = number
  default = 0
  validation {
    condition     = var.nexo_claude_monthly_fallback_cents >= 0 && var.nexo_claude_monthly_fallback_cents == floor(var.nexo_claude_monthly_fallback_cents)
    error_message = "El presupuesto mensual debe expresarse en céntimos USD enteros."
  }
}

resource "google_kms_crypto_key_iam_member" "claude_disk" {
  crypto_key_id = google_kms_crypto_key.data.id
  role          = "roles/cloudkms.cryptoKeyEncrypterDecrypter"
  member        = "serviceAccount:service-${data.google_project.nexo.number}@compute-system.iam.gserviceaccount.com"
}

resource "google_artifact_registry_repository_iam_member" "claude_pull" {
  location   = local.region
  repository = google_artifact_registry_repository.nexo.name
  role       = "roles/artifactregistry.reader"
  member     = google_service_account.nexo["gke-nodes"].member
}

resource "google_compute_router" "claude_egress" {
  name    = "nexo-agente-egress"
  network = google_compute_network.nexo.id
  region  = local.region
}

resource "google_compute_router_nat" "claude_egress" {
  name                               = "nexo-agente-egress"
  router                             = google_compute_router.claude_egress.name
  region                             = local.region
  nat_ip_allocate_option             = "AUTO_ONLY"
  source_subnetwork_ip_ranges_to_nat = "LIST_OF_SUBNETWORKS"
  subnetwork {
    name                    = google_compute_subnetwork.nexo.id
    source_ip_ranges_to_nat = ["ALL_IP_RANGES"]
  }
}
