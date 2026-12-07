variable "nexo_runner_broker_tls_secret" {
  type    = string
  default = null
}

variable "nexo_runner_callbacks_url" {
  type    = string
  default = null
  validation {
    condition     = var.nexo_runner_callbacks_url == null || can(regex("^https://nexo-agente-callbacks[-a-z0-9.]*[.]run[.]app$", var.nexo_runner_callbacks_url))
    error_message = "El proxy debe apuntar al servicio Cloud Run de callbacks."
  }
}

variable "nexo_runner_broker_service_account" {
  type    = string
  default = null
  validation {
    condition = var.nexo_runner_broker_service_account == null || contains([
      "nexo-agente-api@${var.project}.iam.gserviceaccount.com",
      "nexo-agente-broker@${var.project}.iam.gserviceaccount.com",
    ], coalesce(var.nexo_runner_broker_service_account, "default"))
    error_message = "El broker debe usar la SA API de Agente o su SA dedicada."
  }
}

variable "nexo_runner_claude_relay" {
  type = object({
    owner_uid = string
    url       = string
    audience  = string
    ca_secret = optional(string)
  })
  default = null
  validation {
    condition = var.nexo_runner_claude_relay == null || try(
      can(regex("^[A-Za-z0-9._:-]{1,128}$", var.nexo_runner_claude_relay.owner_uid)) &&
      !contains([".", ".."], var.nexo_runner_claude_relay.owner_uid) &&
      can(regex("^https://[a-zA-Z0-9.-]+(:[0-9]+)?/?$", var.nexo_runner_claude_relay.url)) &&
      trimspace(var.nexo_runner_claude_relay.audience) != "" &&
      (var.nexo_runner_claude_relay.ca_secret == null || can(regex("^[a-z0-9]([-a-z0-9.]*[a-z0-9])?$", var.nexo_runner_claude_relay.ca_secret))),
      false
    )
    error_message = "El relay requiere UID, origen HTTPS y audiencia; la CA opcional debe referenciar un Secret Kubernetes."
  }
}

locals {
  runner_broker   = var.nexo_runner_image != null && var.nexo_runner_broker_tls_secret != null && var.nexo_runner_callbacks_url != null
  broker_labels   = { app = "nexo-agente-broker" }
  broker_relay_ca = try(var.nexo_runner_claude_relay.ca_secret, null)
  broker_relay_env = merge(var.nexo_runner_claude_relay == null ? {} : {
    NEXO_CLAUDE_OWNER_UID      = var.nexo_runner_claude_relay.owner_uid
    NEXO_CLAUDE_RELAY_URL      = var.nexo_runner_claude_relay.url
    NEXO_CLAUDE_RELAY_AUDIENCE = var.nexo_runner_claude_relay.audience
    }, local.broker_relay_ca == null ? {} : {
    NODE_EXTRA_CA_CERTS = "/relay-ca/ca.crt"
  })
}

resource "kubernetes_namespace_v1" "agente" {
  metadata {
    name = "nexo-agente-runner"
    labels = {
      "pod-security.kubernetes.io/enforce" = "restricted"
    }
  }
}

resource "kubernetes_service_account_v1" "runner_broker" {
  count = local.runner_broker ? 1 : 0
  metadata {
    name        = "nexo-agente-broker"
    namespace   = kubernetes_namespace_v1.agente.metadata[0].name
    annotations = { "iam.gke.io/gcp-service-account" = coalesce(var.nexo_runner_broker_service_account, "nexo-agente-api@${var.project}.iam.gserviceaccount.com") }
  }
}

resource "kubernetes_deployment_v1" "runner_broker" {
  count = local.runner_broker ? 1 : 0
  metadata {
    name      = "nexo-agente-broker"
    namespace = kubernetes_namespace_v1.agente.metadata[0].name
  }
  spec {
    replicas = 1
    selector { match_labels = local.broker_labels }
    template {
      metadata { labels = local.broker_labels }
      spec {
        service_account_name            = kubernetes_service_account_v1.runner_broker[0].metadata[0].name
        automount_service_account_token = false
        security_context {
          run_as_non_root = true
          run_as_user     = 1000
          fs_group        = 1000
          seccomp_profile { type = "RuntimeDefault" }
        }
        container {
          name    = "broker"
          image   = var.nexo_runner_image
          command = ["node", "/opt/nexo/services/runner/broker.ts"]
          port { container_port = 8443 }
          env {
            name  = "GOOGLE_CLOUD_PROJECT"
            value = var.project
          }
          env {
            name  = "NEXO_CALLBACKS_URL"
            value = var.nexo_runner_callbacks_url
          }
          dynamic "env" {
            for_each = local.broker_relay_env
            content {
              name  = env.key
              value = env.value
            }
          }
          security_context {
            allow_privilege_escalation = false
            read_only_root_filesystem  = true
            capabilities { drop = ["ALL"] }
          }
          volume_mount {
            name       = "tls"
            mount_path = "/tls"
            read_only  = true
          }
          dynamic "volume_mount" {
            for_each = local.broker_relay_ca == null ? [] : [local.broker_relay_ca]
            content {
              name       = "relay-ca"
              mount_path = "/relay-ca"
              read_only  = true
            }
          }
          resources {
            requests = { cpu = "250m", memory = "512Mi" }
            limits   = { cpu = "250m", memory = "512Mi" }
          }
          readiness_probe {
            tcp_socket { port = 8443 }
          }
        }
        volume {
          name = "tls"
          secret { secret_name = var.nexo_runner_broker_tls_secret }
        }
        dynamic "volume" {
          for_each = local.broker_relay_ca == null ? [] : [local.broker_relay_ca]
          content {
            name = "relay-ca"
            secret {
              secret_name = volume.value
              items {
                key  = "ca.crt"
                path = "ca.crt"
              }
            }
          }
        }
      }
    }
  }
}

resource "kubernetes_service_v1" "runner_broker" {
  for_each = local.runner_broker ? toset(["nexo-agente-api", "nexo-agente-model-proxy", "nexo-agente-search-proxy"]) : toset([])
  metadata {
    name      = each.key
    namespace = kubernetes_namespace_v1.agente.metadata[0].name
  }
  spec {
    selector = local.broker_labels
    port {
      port        = 8443
      target_port = 8443
    }
  }
}

resource "kubernetes_network_policy_v1" "runner_broker_ingress" {
  count = local.runner_broker ? 1 : 0
  metadata {
    name      = "nexo-agente-broker"
    namespace = kubernetes_namespace_v1.agente.metadata[0].name
  }
  spec {
    pod_selector { match_labels = local.broker_labels }
    policy_types = ["Ingress"]
    ingress {
      from {
        namespace_selector { match_labels = { "kubernetes.io/metadata.name" = kubernetes_namespace_v1.agente.metadata[0].name } }
        pod_selector { match_labels = local.runner_labels }
      }
      ports {
        protocol = "TCP"
        port     = "8443"
      }
    }
  }
}
