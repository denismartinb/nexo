terraform {
  required_providers {
    kubernetes = { source = "hashicorp/kubernetes", version = "2.38.0" }
  }
}

variable "project" { type = string }
variable "region" { type = string }
variable "namespace" { type = string }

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

locals {
  browser       = var.nexo_browser == null ? {} : { browser = var.nexo_browser }
  browser_label = { app = "nexo-browser-worker" }
}

resource "kubernetes_service_account_v1" "browser" {
  for_each = local.browser
  metadata {
    name      = "nexo-browser"
    namespace = var.namespace
  }
  automount_service_account_token = false
}

resource "kubernetes_network_policy_v1" "browser" {
  for_each = local.browser
  metadata {
    name      = "nexo-browser"
    namespace = var.namespace
  }
  spec {
    pod_selector {
      match_labels = local.browser_label
    }
    policy_types = ["Ingress", "Egress"]
    ingress {
      from {
        ip_block { cidr = "10.20.0.0/24" }
      }
      ports { port = "8443" }
    }
    egress {
      ports {
        port     = "53"
        protocol = "UDP"
      }
      ports {
        port     = "53"
        protocol = "TCP"
      }
    }
    egress {
      to {
        ip_block {
          cidr   = "0.0.0.0/0"
          except = ["10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.168.0.0/16"]
        }
      }
      ports { port = "443" }
    }
    dynamic "egress" {
      for_each = each.value.project_preview ? [1] : []
      content {
        to {
          pod_selector {
            match_labels = local.project_preview_label
          }
        }
        ports { port = "8080" }
      }
    }
  }
}

resource "kubernetes_deployment_v1" "browser" {
  for_each = local.browser
  metadata {
    name      = "nexo-browser-worker"
    namespace = var.namespace
  }
  spec {
    replicas = 1
    strategy { type = "Recreate" }
    selector { match_labels = local.browser_label }
    template {
      metadata { labels = local.browser_label }
      spec {
        runtime_class_name              = "gvisor"
        service_account_name            = kubernetes_service_account_v1.browser[each.key].metadata[0].name
        automount_service_account_token = false
        security_context {
          run_as_non_root = true
          run_as_user     = 1000
          run_as_group    = 1000
          fs_group        = 1000
          seccomp_profile { type = "RuntimeDefault" }
        }
        container {
          name  = "browser"
          image = each.value.image
          port { container_port = 8443 }
          security_context {
            allow_privilege_escalation = false
            read_only_root_filesystem  = true
            capabilities { drop = ["ALL"] }
          }
          resources {
            requests = { cpu = "1", memory = "2Gi", ephemeral-storage = "1Gi" }
            limits   = { cpu = "2", memory = "3Gi", ephemeral-storage = "1Gi" }
          }
          dynamic "env" {
            for_each = {
              NEXO_BROWSER_CALLER  = "nexo-agente-api@${var.project}.iam.gserviceaccount.com"
              NEXO_BROWSER_TLS     = "/tls"
              NEXO_BROWSER_HOSTS   = join(",", sort(tolist(each.value.hosts)))
              NEXO_BROWSER_FORMS   = join(",", sort(tolist(each.value.forms)))
              NEXO_PROJECT_PREVIEW = tostring(each.value.project_preview)
            }
            content {
              name  = env.key
              value = env.value
            }
          }
          readiness_probe {
            http_get {
              port   = "8443"
              path   = "/health"
              scheme = "HTTPS"
            }
          }
          liveness_probe {
            http_get {
              port   = "8443"
              path   = "/health"
              scheme = "HTTPS"
            }
          }
          volume_mount {
            name       = "tls"
            mount_path = "/tls"
            read_only  = true
          }
          volume_mount {
            name       = "tmp"
            mount_path = "/tmp"
          }
        }
        volume {
          name = "tls"
          secret { secret_name = each.value.tls_secret }
        }
        volume {
          name = "tmp"
          empty_dir { size_limit = "512Mi" }
        }
      }
    }
  }
  depends_on = [kubernetes_network_policy_v1.browser]
}

resource "kubernetes_service_v1" "browser" {
  for_each = local.browser
  metadata {
    name        = "nexo-browser-private"
    namespace   = var.namespace
    annotations = { "networking.gke.io/load-balancer-type" = "Internal" }
  }
  spec {
    type                        = "LoadBalancer"
    external_traffic_policy     = "Local"
    load_balancer_source_ranges = ["10.20.0.0/24"]
    load_balancer_ip            = each.value.private_ip
    selector                    = local.browser_label
    port { port = 8443 }
  }
}

resource "kubernetes_pod_disruption_budget_v1" "browser_worker" {
  for_each = local.browser
  metadata {
    name      = "nexo-browser-worker"
    namespace = var.namespace
  }
  spec {
    max_unavailable = "0"
    selector { match_labels = local.browser_label }
  }
}
