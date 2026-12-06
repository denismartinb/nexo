variable "nexo_agente_browser_default_deny" {
  type        = bool
  default     = false
  description = "Activa únicamente después de crear el namespace aislado nexo-agente-browser."
}

resource "kubernetes_network_policy_v1" "agente_browser_default_deny" {
  count = var.nexo_agente_browser_default_deny ? 1 : 0
  metadata {
    name      = "nexo-agente-browser-default-deny"
    namespace = "nexo-agente-browser"
  }
  spec {
    pod_selector {}
    policy_types = ["Ingress", "Egress"]
  }
}

resource "kubernetes_network_policy_v1" "agente_browser_dns" {
  count = var.nexo_agente_browser_default_deny ? 1 : 0
  metadata {
    name      = "nexo-agente-browser-kube-dns"
    namespace = "nexo-agente-browser"
  }
  spec {
    pod_selector {}
    policy_types = ["Egress"]
    egress {
      to {
        namespace_selector {
          match_labels = { "kubernetes.io/metadata.name" = "kube-system" }
        }
        pod_selector {
          match_labels = { "k8s-app" = "kube-dns" }
        }
      }
      ports {
        port     = "53"
        protocol = "UDP"
      }
      ports {
        port     = "53"
        protocol = "TCP"
      }
    }
  }
}
