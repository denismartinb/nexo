terraform {
  required_providers {
    kubernetes = { source = "hashicorp/kubernetes", version = "2.38.0" }
  }
}

variable "project" { type = string }
variable "region" { type = string }
variable "namespace" { type = string }
variable "runner_service_account" { type = string }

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

locals {
  worker = var.nexo_claude_image == null ? {} : { claude = var.nexo_claude_image }
  tls    = var.nexo_claude_tls_secret == null ? {} : local.worker
  labels = { app = "nexo", component = "claude-worker" }
}

resource "kubernetes_storage_class_v1" "claude" {
  for_each = local.worker
  metadata {
    name = "nexo-claude-cmek"
  }
  storage_provisioner = "pd.csi.storage.gke.io"
  reclaim_policy      = "Delete"
  volume_binding_mode = "WaitForFirstConsumer"
  parameters = {
    type                      = "pd-balanced"
    "disk-encryption-kms-key" = "projects/${var.project}/locations/${var.region}/keyRings/nexo-agente/cryptoKeys/nexo-agente-data"
  }
}

resource "kubernetes_network_policy_v1" "claude" {
  for_each = local.worker
  metadata {
    name      = "nexo-claude-worker"
    namespace = var.namespace
  }
  spec {
    pod_selector {
      match_labels = local.labels
    }
    policy_types = ["Ingress", "Egress"]
    dynamic "ingress" {
      for_each = local.tls
      content {
        from {
          ip_block { cidr = "10.20.0.0/24" }
        }
        ports { port = "8443" }
      }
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
          except = ["10.0.0.0/8", "100.64.0.0/10", "169.254.0.0/16", "172.16.0.0/12", "192.168.0.0/16"]
        }
      }
      ports { port = "443" }
    }
  }
}

resource "kubernetes_stateful_set_v1" "claude" {
  for_each = local.worker
  metadata {
    name      = "nexo-claude-worker"
    namespace = var.namespace
  }
  spec {
    replicas     = 1
    service_name = kubernetes_service_v1.claude_headless[each.key].metadata[0].name
    selector {
      match_labels = local.labels
    }
    template {
      metadata {
        labels = local.labels
      }
      spec {
        service_account_name             = var.runner_service_account
        automount_service_account_token  = false
        termination_grace_period_seconds = 10
        security_context {
          run_as_non_root = true
          run_as_user     = 1000
          run_as_group    = 1000
          fs_group        = 1000
          seccomp_profile { type = "RuntimeDefault" }
        }
        container {
          name  = "worker"
          image = each.value
          port { container_port = 8443 }
          env {
            name  = "NEXO_LOCAL_PREVIEW"
            value = tostring(var.nexo_claude_tls_secret == null)
          }
          env {
            name  = "NEXO_ENABLE_CLAUDE_CODES"
            value = tostring(var.nexo_enable_claude_codes && var.nexo_claude_tls_secret != null)
          }
          env {
            name  = "NEXO_CLAUDE_AUDIENCE"
            value = "nexo-claude-worker"
          }
          env {
            name  = "NEXO_CLAUDE_CALLER"
            value = "nexo-agente-api@${var.project}.iam.gserviceaccount.com"
          }
          env {
            name  = "NEXO_CLAUDE_TLS_DIR"
            value = "/tls"
          }
          security_context {
            allow_privilege_escalation = false
            read_only_root_filesystem  = true
            capabilities { drop = ["ALL"] }
          }
          resources {
            requests = { cpu = "500m", memory = "1Gi", ephemeral-storage = "1Gi" }
            limits   = { cpu = "500m", memory = "1Gi", ephemeral-storage = "1Gi" }
          }
          volume_mount {
            name       = "profile"
            mount_path = "/profile"
          }
          volume_mount {
            name       = "tmp"
            mount_path = "/tmp"
          }
          dynamic "volume_mount" {
            for_each = local.tls
            content {
              name       = "tls"
              mount_path = "/tls"
              read_only  = true
            }
          }
          readiness_probe {
            exec {
              command = ["node", "-e", "const tls=process.env.NEXO_LOCAL_PREVIEW!=='true'; require(tls?'https':'http').get({hostname:'127.0.0.1',port:8443,path:'/health',rejectUnauthorized:false}, r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"]
            }
            initial_delay_seconds = 2
            period_seconds        = 10
          }
          liveness_probe {
            exec {
              command = ["node", "-e", "const tls=process.env.NEXO_LOCAL_PREVIEW!=='true'; require(tls?'https':'http').get({hostname:'127.0.0.1',port:8443,path:'/health',rejectUnauthorized:false}, r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"]
            }
            initial_delay_seconds = 15
            period_seconds        = 10
          }
        }
        volume {
          name = "tmp"
          empty_dir { size_limit = "256Mi" }
        }
        dynamic "volume" {
          for_each = local.tls
          content {
            name = "tls"
            secret { secret_name = var.nexo_claude_tls_secret }
          }
        }
      }
    }
    volume_claim_template {
      metadata { name = "profile" }
      spec {
        access_modes       = ["ReadWriteOnce"]
        storage_class_name = kubernetes_storage_class_v1.claude[each.key].metadata[0].name
        resources { requests = { storage = "10Gi" } }
      }
    }
  }
  depends_on = [kubernetes_network_policy_v1.claude]
}

resource "kubernetes_service_v1" "claude_headless" {
  for_each = local.worker
  metadata {
    name      = "nexo-claude-worker"
    namespace = var.namespace
  }
  spec {
    cluster_ip = "None"
    selector   = local.labels
    port { port = 8443 }
  }
}

resource "kubernetes_service_v1" "claude_internal" {
  for_each = local.tls
  metadata {
    name        = "nexo-claude-private"
    namespace   = var.namespace
    annotations = { "networking.gke.io/load-balancer-type" = "Internal" }
  }
  spec {
    type                        = "LoadBalancer"
    external_traffic_policy     = "Local"
    load_balancer_source_ranges = ["10.20.0.0/24"]
    load_balancer_ip            = var.nexo_claude_private_ip
    selector                    = local.labels
    port { port = 8443 }
  }
}

resource "kubernetes_pod_disruption_budget_v1" "claude_worker" {
  for_each = local.worker
  metadata {
    name      = "nexo-claude-worker"
    namespace = var.namespace
  }
  spec {
    max_unavailable = "0"
    selector { match_labels = local.labels }
  }
}
