locals {
  project_preview       = { for key, value in local.browser : key => value if value.project_preview }
  project_preview_label = { app = "nexo-project-preview" }
}

resource "kubernetes_network_policy_v1" "project_preview" {
  for_each = local.project_preview
  metadata {
    name      = "nexo-project-preview"
    namespace = var.namespace
  }
  spec {
    pod_selector {
      match_labels = local.project_preview_label
    }
    policy_types = ["Ingress", "Egress"]
    ingress {
      from {
        pod_selector {
          match_labels = local.browser_label
        }
      }
      ports { port = "8080" }
    }
  }
}

resource "kubernetes_deployment_v1" "project_preview" {
  for_each = local.project_preview
  metadata {
    name      = "nexo-project-preview"
    namespace = var.namespace
  }
  spec {
    replicas = 1
    selector {
      match_labels = local.project_preview_label
    }
    template {
      metadata { labels = local.project_preview_label }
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
          name    = "preview"
          image   = each.value.image
          command = ["node", "project-preview-server.mjs"]
          port { container_port = 8080 }
          security_context {
            allow_privilege_escalation = false
            read_only_root_filesystem  = true
            capabilities { drop = ["ALL"] }
          }
          resources {
            requests = { cpu = "1", memory = "2Gi", ephemeral-storage = "1Gi" }
            limits   = { cpu = "2", memory = "3Gi", ephemeral-storage = "1Gi" }
          }
          readiness_probe {
            http_get {
              port = "8080"
              path = "/health"
            }
          }
          liveness_probe {
            http_get {
              port = "8080"
              path = "/health"
            }
          }
          volume_mount {
            name       = "tmp"
            mount_path = "/tmp"
          }
        }
        volume {
          name = "tmp"
          empty_dir { size_limit = "512Mi" }
        }
      }
    }
  }
  depends_on = [kubernetes_network_policy_v1.project_preview]
}

resource "kubernetes_service_v1" "project_preview" {
  for_each = local.project_preview
  metadata {
    name      = "nexo-project-preview"
    namespace = var.namespace
  }
  spec {
    selector = local.project_preview_label
    port { port = 8080 }
  }
}

resource "kubernetes_pod_disruption_budget_v1" "project_preview" {
  for_each = local.project_preview
  metadata {
    name      = "nexo-project-preview"
    namespace = var.namespace
  }
  spec {
    max_unavailable = "0"
    selector { match_labels = local.project_preview_label }
  }
}
