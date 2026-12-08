module "sites" {
  source     = "./modules/sites"
  project    = var.project
  region     = var.region
  kms_key    = google_kms_crypto_key.data.id
  depends_on = [google_kms_crypto_key_iam_member.storage]
}

output "sites_bucket" { value = module.sites.bucket }

variable "sites_domain" {
  type     = string
  default  = null
  nullable = true

  validation {
    condition     = var.sites_domain == null || can(regex("^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?[.])+[a-z]{2,63}$", var.sites_domain))
    error_message = "sites_domain debe ser un dominio DNS sin esquema, comodín ni ruta."
  }
}

variable "project_gateway_image" {
  type    = string
  default = null
  validation {
    condition     = var.project_gateway_image == null || can(regex("@sha256:[0-9a-f]{64}$", var.project_gateway_image))
    error_message = "Usa una imagen de nexo-projects fijada por digest."
  }
}

variable "project_app_origin" {
  type    = string
  default = null
}

variable "project_preview_signing_secret" {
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

locals {
  project_gateways = var.project_gateway_image == null ? toset([]) : toset(var.sites_domain == null ? ["preview"] : ["preview", "public"])
  public_sites     = var.sites_domain == null ? 0 : 1
  project_storage_env = var.project_gateway_image == null ? {} : {
    NEXO_PROJECT_BUILDS_BUCKET  = google_storage_bucket.project_builds.name
    NEXO_RUNNER_ARTIFACT_BUCKET = google_storage_bucket.agente_outputs.name
  }
  project_env = merge(local.project_storage_env, var.project_gateway_image == null ? {} : {
    NEXO_APP_ORIGIN     = var.project_app_origin
    NEXO_PREVIEW_ORIGIN = google_cloud_run_v2_service.project_gateway["preview"].uri
    }, var.sites_domain == null ? {} : {
    NEXO_SITES_DOMAIN  = var.sites_domain
    NEXO_SITES_BUCKET  = module.sites.bucket
    NEXO_SITES_URL_MAP = google_compute_url_map.public_sites[0].name
  })
  preview_secret_env = var.project_gateway_image == null ? {} : {
    NEXO_PREVIEW_SIGNING_KEY = { secret = var.project_preview_signing_secret, version = "latest" }
  }
}

resource "google_project_service" "sites_certificate_manager" {
  count              = local.public_sites
  project            = local.project
  service            = "certificatemanager.googleapis.com"
  disable_on_destroy = false
}

resource "google_storage_bucket" "project_builds" {
  name                        = "nexo-agente-project-builds-${local.project}"
  location                    = local.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"
  force_destroy               = false

  encryption {
    default_kms_key_name = google_kms_crypto_key.data.id
  }

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [google_kms_crypto_key_iam_member.storage]
}

resource "google_service_account" "project_gateway" {
  for_each   = local.project_gateways
  account_id = "nexo-agente-project-${each.key}"
}

resource "google_project_iam_member" "project_gateway_firestore" {
  for_each = local.project_gateways
  project  = local.project
  role     = each.key == "preview" ? "roles/datastore.viewer" : "roles/datastore.user"
  member   = google_service_account.project_gateway[each.key].member

  condition {
    title      = "nexo-projects-database"
    expression = "resource.name == 'projects/${local.project}/databases/${local.live_database}'"
  }
}

resource "google_storage_bucket_iam_member" "project_gateway" {
  for_each = local.project_gateways
  bucket   = each.key == "preview" ? google_storage_bucket.project_builds.name : module.sites.bucket
  role     = "roles/storage.objectViewer"
  member   = google_service_account.project_gateway[each.key].member
}

resource "google_secret_manager_secret_iam_member" "project_gateway" {
  for_each  = local.project_gateways
  secret_id = each.key == "preview" ? var.project_preview_signing_secret : var.sites_captcha_secret
  role      = "roles/secretmanager.secretAccessor"
  member    = google_service_account.project_gateway[each.key].member
}

resource "google_secret_manager_secret_iam_member" "project_preview_api" {
  count     = var.project_gateway_image == null ? 0 : 1
  secret_id = var.project_preview_signing_secret
  role      = "roles/secretmanager.secretAccessor"
  member    = google_service_account.nexo["api"].member
}

resource "google_storage_bucket_iam_member" "project_builds_runtime" {
  for_each = var.project_gateway_image == null ? {} : {
    api       = google_service_account.nexo["api"].member
    callbacks = google_service_account.callbacks.member
  }
  bucket = google_storage_bucket.project_builds.name
  role   = "roles/storage.objectUser"
  member = each.value
}

resource "google_storage_bucket_iam_member" "sites_api" {
  count  = local.public_sites
  bucket = module.sites.bucket
  role   = "roles/storage.objectUser"
  member = google_service_account.nexo["api"].member
}

resource "google_cloud_run_v2_service" "project_gateway" {
  for_each             = local.project_gateways
  name                 = "nexo-agente-project-${each.key}"
  location             = local.region
  ingress              = each.key == "preview" ? "INGRESS_TRAFFIC_ALL" : "INGRESS_TRAFFIC_INTERNAL_LOAD_BALANCER"
  iap_enabled          = each.key == "preview"
  invoker_iam_disabled = each.key == "public"

  template {
    service_account = google_service_account.project_gateway[each.key].email
    scaling {
      min_instance_count = 0
    }
    containers {
      image = var.project_gateway_image
      dynamic "env" {
        for_each = merge({
          GOOGLE_CLOUD_PROJECT    = local.project
          NEXO_FIRESTORE_DATABASE = local.live_database
          NEXO_COLLECTION_PREFIX  = "agente_"
          }, each.key == "preview" ? {
          NEXO_PROJECT_GATEWAY       = each.key
          NEXO_APP_ORIGIN            = var.project_app_origin
          NEXO_PROJECT_BUILDS_BUCKET = google_storage_bucket.project_builds.name
          } : {
          NEXO_PROJECT_GATEWAY           = each.key
          NEXO_SITES_DOMAIN              = var.sites_domain
          NEXO_SITES_BUCKET              = module.sites.bucket
          NEXO_PROJECT_NOTIFICATIONS_URL = var.project_notifications_url
          }, each.key == "public" && var.apps_session_secret != null ? {
          NEXO_APPS_INTERNAL_URL = module.callbacks.url
        } : {})
        content {
          name  = env.key
          value = env.value
        }
      }
      env {
        name = each.key == "preview" ? "NEXO_PREVIEW_SIGNING_KEY" : "NEXO_SITES_CAPTCHA_SECRET"
        value_source {
          secret_key_ref {
            secret  = each.key == "preview" ? var.project_preview_signing_secret : var.sites_captcha_secret
            version = "latest"
          }
        }
      }
      # P22 · Nexo Data: clave de sesión de las apps (ver apps-data.tf).
      dynamic "env" {
        for_each = each.key == "public" && var.apps_session_secret != null ? [var.apps_session_secret] : []
        content {
          name = "NEXO_APPS_SESSION_SECRET"
          value_source {
            secret_key_ref {
              secret  = env.value
              version = "latest"
            }
          }
        }
      }
    }
  }

  lifecycle {
    precondition {
      condition     = each.key != "preview" || (var.project_app_origin != null && var.project_preview_signing_secret != null)
      error_message = "La vista previa requiere project_app_origin y project_preview_signing_secret."
    }
    precondition {
      condition     = each.key != "public" || (var.sites_captcha_secret != null && var.project_notifications_url != null)
      error_message = "La publicación requiere sites_captcha_secret y project_notifications_url."
    }
  }

  depends_on = [google_project_service.api["run.googleapis.com"], google_secret_manager_secret_iam_member.project_gateway,
  google_secret_manager_secret_iam_member.apps_session]
}

resource "google_cloud_run_v2_service_iam_member" "project_preview_iap" {
  count    = var.project_gateway_image == null ? 0 : 1
  name     = google_cloud_run_v2_service.project_gateway["preview"].name
  location = local.region
  role     = "roles/run.invoker"
  member   = google_cloud_run_v2_service_iam_member.iap_invoker.member
}

resource "google_iap_web_cloud_run_service_iam_member" "project_preview_owner" {
  for_each               = var.project_gateway_image == null ? toset([]) : local.web_emails
  project                = local.project
  location               = local.region
  cloud_run_service_name = google_cloud_run_v2_service.project_gateway["preview"].name
  role                   = "roles/iap.httpsResourceAccessor"
  member                 = google_iap_web_cloud_run_service_iam_member.owner[each.key].member
}

resource "google_compute_region_network_endpoint_group" "public_sites" {
  count                 = local.public_sites
  name                  = "nexo-agente-public-sites"
  network_endpoint_type = "SERVERLESS"
  region                = local.region
  cloud_run {
    service = google_cloud_run_v2_service.project_gateway["public"].name
  }

  lifecycle {
    precondition {
      condition     = var.project_gateway_image != null
      error_message = "Configura project_gateway_image para activar sites_domain."
    }
  }
}

resource "google_compute_backend_service" "public_sites" {
  count                  = local.public_sites
  name                   = "nexo-agente-public-sites"
  protocol               = "HTTP"
  load_balancing_scheme  = "EXTERNAL_MANAGED"
  enable_cdn             = true
  custom_request_headers = ["X-Nexo-Edge-Client-IP:{client_ip_address}"]

  backend {
    group = google_compute_region_network_endpoint_group.public_sites[0].id
  }

  cdn_policy {
    cache_mode        = "USE_ORIGIN_HEADERS"
    negative_caching  = false
    serve_while_stale = 0
    cache_key_policy {
      include_host         = true
      include_protocol     = true
      include_query_string = true
    }
  }
}

resource "google_compute_url_map" "public_sites" {
  count           = local.public_sites
  name            = "nexo-agente-public-sites"
  default_service = google_compute_backend_service.public_sites[0].id
}

resource "google_certificate_manager_dns_authorization" "public_sites" {
  count  = local.public_sites
  name   = "nexo-agente-public-sites"
  domain = var.sites_domain

  depends_on = [google_project_service.sites_certificate_manager]
}

resource "google_certificate_manager_certificate" "public_sites" {
  count = local.public_sites
  name  = "nexo-agente-public-sites"
  managed {
    domains            = ["*.${var.sites_domain}"]
    dns_authorizations = [google_certificate_manager_dns_authorization.public_sites[0].id]
  }
}

resource "google_certificate_manager_certificate_map" "public_sites" {
  count = local.public_sites
  name  = "nexo-agente-public-sites"
}

resource "google_certificate_manager_certificate_map_entry" "public_sites" {
  count        = local.public_sites
  name         = "nexo-agente-public-sites"
  map          = google_certificate_manager_certificate_map.public_sites[0].name
  hostname     = "*.${var.sites_domain}"
  certificates = [google_certificate_manager_certificate.public_sites[0].id]
}

resource "google_compute_target_https_proxy" "public_sites" {
  count           = local.public_sites
  name            = "nexo-agente-public-sites"
  url_map         = google_compute_url_map.public_sites[0].id
  certificate_map = "//certificatemanager.googleapis.com/${google_certificate_manager_certificate_map.public_sites[0].id}"

  depends_on = [google_certificate_manager_certificate_map_entry.public_sites]
}

resource "google_compute_global_address" "public_sites" {
  count = local.public_sites
  name  = "nexo-agente-public-sites"
}

resource "google_compute_global_forwarding_rule" "public_sites" {
  count                 = local.public_sites
  name                  = "nexo-agente-public-sites"
  load_balancing_scheme = "EXTERNAL_MANAGED"
  port_range            = "443"
  ip_address            = google_compute_global_address.public_sites[0].address
  target                = google_compute_target_https_proxy.public_sites[0].id
}

output "project_preview_origin" {
  value = try(google_cloud_run_v2_service.project_gateway["preview"].uri, null)
}

output "sites_dns" {
  value = var.sites_domain == null ? null : {
    wildcard_address = google_compute_global_address.public_sites[0].address
    authorization    = google_certificate_manager_dns_authorization.public_sites[0].dns_resource_record[0]
  }
}
