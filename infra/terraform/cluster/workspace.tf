resource "kubernetes_namespace_v1" "workspace" {
  metadata {
    name = "nexo-workspace"
    labels = {
      "app"                                = "nexo"
      "pod-security.kubernetes.io/enforce" = "restricted"
    }
  }
}

resource "kubernetes_service_account_v1" "workspace" {
  metadata {
    name      = "nexo-workspace-runner"
    namespace = kubernetes_namespace_v1.workspace.metadata[0].name
  }
  automount_service_account_token = false
}

resource "kubernetes_network_policy_v1" "workspace" {
  metadata {
    name      = "nexo-workspace-deny-network"
    namespace = kubernetes_namespace_v1.workspace.metadata[0].name
  }
  spec {
    pod_selector {}
    policy_types = ["Ingress", "Egress"]
  }
}

resource "kubernetes_resource_quota_v1" "workspace" {
  metadata {
    name      = "nexo-workspace-budget"
    namespace = kubernetes_namespace_v1.workspace.metadata[0].name
  }
  spec {
    hard = {
      "pods"                       = "4"
      "count/jobs.batch"           = "8"
      "count/configmaps"           = "20"
      "requests.cpu"               = "4"
      "requests.memory"            = "8Gi"
      "requests.ephemeral-storage" = "8Gi"
      "limits.cpu"                 = "8"
      "limits.memory"              = "12Gi"
      "limits.ephemeral-storage"   = "8Gi"
    }
  }
}
