variable "nexo_runner_image" {
  type    = string
  default = null
  validation {
    condition     = var.nexo_runner_image == null || can(regex("^${var.region}-docker[.]pkg[.]dev/${var.project}/nexo-agente/nexo-runner@sha256:[a-f0-9]{64}$", var.nexo_runner_image))
    error_message = "Usa el digest de la imagen privada de nexo-runner."
  }
}

variable "callbacks_service_account_unique_id" {
  type    = string
  default = null
}

locals {
  runner_labels = { app = "nexo-agente-runner" }
  runner_callbacks_principals = compact([
    "nexo-agente-callbacks@${var.project}.iam.gserviceaccount.com",
    var.callbacks_service_account_unique_id,
  ])
}

resource "kubernetes_service_account_v1" "runner" {
  metadata {
    name      = "nexo-agente-runner"
    namespace = kubernetes_namespace_v1.agente.metadata[0].name
    annotations = {
      "iam.gke.io/gcp-service-account" = "nexo-agente-runner@${var.project}.iam.gserviceaccount.com"
    }
  }
  automount_service_account_token = false
}

resource "kubernetes_network_policy_v1" "runner_egress" {
  metadata {
    name      = "nexo-agente-runner-network"
    namespace = kubernetes_namespace_v1.agente.metadata[0].name
  }
  spec {
    pod_selector {
      match_labels = local.runner_labels
    }
    policy_types = ["Ingress", "Egress"]
    egress {
      to {
        ip_block { cidr = "169.254.20.10/32" }
      }
      to {
        namespace_selector {
          match_labels = { "kubernetes.io/metadata.name" = "kube-system" }
        }
        pod_selector {
          match_labels = { k8s-app = "kube-dns" }
        }
      }
      ports {
        protocol = "UDP"
        port     = "53"
      }
      ports {
        protocol = "TCP"
        port     = "53"
      }
    }
    egress {
      to {
        namespace_selector {
          match_labels = { "kubernetes.io/metadata.name" = kubernetes_namespace_v1.agente.metadata[0].name }
        }
        pod_selector {
          match_labels = local.broker_labels
        }
      }
      to {
        namespace_selector {
          match_labels = { "kubernetes.io/metadata.name" = kubernetes_namespace_v1.agente.metadata[0].name }
        }
        pod_selector {
          match_labels = { app = "nexo-agente-npm-proxy" }
        }
      }
      ports {
        protocol = "TCP"
        port     = "8443"
      }
    }
  }
}

resource "kubernetes_manifest" "runner_job_policy" {
  count = var.nexo_runner_image == null ? 0 : 1
  manifest = {
    apiVersion = "admissionregistration.k8s.io/v1"
    kind       = "ValidatingAdmissionPolicy"
    metadata   = { name = "nexo-agente-runner-jobs" }
    spec = {
      failurePolicy = "Fail"
      matchConstraints = {
        namespaceSelector = {
          matchLabels = { "kubernetes.io/metadata.name" = kubernetes_namespace_v1.agente.metadata[0].name }
        }
        resourceRules = [{ apiGroups = ["batch"], apiVersions = ["v1"], operations = ["CREATE", "UPDATE"], resources = ["jobs"] }]
      }
      variables = [
        { name = "pod", expression = "object.spec.template.spec" },
        { name = "runner", expression = "variables.pod.containers[0]" },
      ]
      validations = [
        { expression = "object.metadata.name.startsWith('nexo-agente-f1-') && has(object.spec.template.metadata.labels) && 'app' in object.spec.template.metadata.labels && object.spec.template.metadata.labels.app == 'nexo-agente-runner'", message = "El Job requiere el nombre y la etiqueta que aplican la política de red del agente." },
        { expression = "variables.pod.runtimeClassName == 'gvisor' && variables.pod.serviceAccountName == 'nexo-agente-runner' && variables.pod.automountServiceAccountToken == false && variables.pod.restartPolicy == 'Never'", message = "El agente requiere su sandbox y su cuenta dedicada." },
        { expression = "variables.pod.containers.size() == 1 && !has(variables.pod.initContainers) && !has(variables.pod.ephemeralContainers) && variables.runner.image == '${var.nexo_runner_image}' && !has(variables.runner.command) && !has(variables.runner.args)", message = "El agente requiere la imagen fijada por digest." },
        { expression = "variables.pod.volumes.all(v, v.name in ['work', 'tmp'] && has(v.emptyDir)) && !has(variables.pod.imagePullSecrets) && !has(variables.runner.envFrom) && variables.runner.env.all(e, !has(e.valueFrom) && e.name in ['USER_ID', 'MISSION_ID', 'NEXO_RUNNER_SEQ', 'NEXO_RUNNER_MODEL', 'NEXO_RUNNER_STORE_URL', 'NEXO_RUNNER_PROXY_CA', 'NEXO_RUNNER_TOKEN', 'NPM_REGISTRY', 'NEXO_RUNNER_ALLOW_SCRIPTED_REMOTE', 'NEXO_COLLECTION_PREFIX'])", message = "El agente no admite secretos de Kubernetes ni credenciales de terceros." },
        { expression = "!variables.runner.env.exists(e, e.name == 'NEXO_RUNNER_MODEL' && e.value == 'scripted') || (variables.runner.env.exists(e, e.name == 'NEXO_RUNNER_ALLOW_SCRIPTED_REMOTE' && e.value == '1') && variables.runner.env.exists(e, e.name == 'NEXO_COLLECTION_PREFIX' && e.value.matches('^[a-zA-Z0-9_-]+$') && e.value != 'agente_'))", message = "Scripted remoto exige activación explícita y un prefijo aislado." },
        { expression = "variables.runner.securityContext.readOnlyRootFilesystem == true && variables.runner.securityContext.allowPrivilegeEscalation == false && object.spec.activeDeadlineSeconds <= 21600 && object.spec.ttlSecondsAfterFinished <= 300 && object.spec.backoffLimit == 0", message = "La ejecución del agente debe ser efímera." },
      ]
    }
  }
}

resource "kubernetes_manifest" "runner_job_policy_binding" {
  count = var.nexo_runner_image == null ? 0 : 1
  manifest = {
    apiVersion = "admissionregistration.k8s.io/v1"
    kind       = "ValidatingAdmissionPolicyBinding"
    metadata   = { name = "nexo-agente-runner-jobs" }
    spec       = { policyName = kubernetes_manifest.runner_job_policy[0].manifest.metadata.name, validationActions = ["Deny"] }
  }
}

resource "kubernetes_resource_quota_v1" "runner" {
  metadata {
    name      = "nexo-agente-runner-budget"
    namespace = kubernetes_namespace_v1.agente.metadata[0].name
  }
  spec {
    hard = {
      "count/jobs.batch" = "8"
      "requests.memory"  = "17Gi"
      "limits.memory"    = "17Gi"
    }
  }
}

moved {
  from = kubernetes_role_v1.runner_api
  to   = kubernetes_role_v1.runner_callbacks
}

moved {
  from = kubernetes_role_binding_v1.runner_api
  to   = kubernetes_role_binding_v1.runner_callbacks
}

resource "kubernetes_role_v1" "runner_callbacks" {
  count = var.nexo_runner_image == null ? 0 : 1
  metadata {
    name      = "nexo-agente-runner-api"
    namespace = kubernetes_namespace_v1.agente.metadata[0].name
  }
  rule {
    api_groups = ["batch"]
    resources  = ["jobs"]
    verbs      = ["create", "get", "delete"]
  }
}

resource "kubernetes_role_binding_v1" "runner_callbacks" {
  count = var.nexo_runner_image == null ? 0 : 1
  metadata {
    name      = "nexo-agente-runner-api"
    namespace = kubernetes_namespace_v1.agente.metadata[0].name
  }
  role_ref {
    api_group = "rbac.authorization.k8s.io"
    kind      = "Role"
    name      = kubernetes_role_v1.runner_callbacks[0].metadata[0].name
  }
  dynamic "subject" {
    for_each = toset(local.runner_callbacks_principals)
    content {
      api_group = "rbac.authorization.k8s.io"
      kind      = "User"
      name      = subject.value
    }
  }
  depends_on = [kubernetes_manifest.runner_job_policy_binding, kubernetes_network_policy_v1.runner_egress]
}

resource "kubernetes_role_v1" "runner_cleanup" {
  count = var.nexo_runner_image == null ? 0 : 1
  metadata {
    name      = "nexo-agente-runner-cleanup"
    namespace = kubernetes_namespace_v1.agente.metadata[0].name
  }
  rule {
    api_groups = ["batch"]
    resources  = ["jobs"]
    verbs      = ["get", "delete"]
  }
}

resource "kubernetes_role_binding_v1" "runner_cleanup" {
  count = var.nexo_runner_image == null ? 0 : 1
  metadata {
    name      = kubernetes_role_v1.runner_cleanup[0].metadata[0].name
    namespace = kubernetes_namespace_v1.agente.metadata[0].name
  }
  role_ref {
    api_group = "rbac.authorization.k8s.io"
    kind      = "Role"
    name      = kubernetes_role_v1.runner_cleanup[0].metadata[0].name
  }
  dynamic "subject" {
    for_each = toset(local.workspace_api_principals)
    content {
      api_group = "rbac.authorization.k8s.io"
      kind      = "User"
      name      = subject.value
    }
  }
}
