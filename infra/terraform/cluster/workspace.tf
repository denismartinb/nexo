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
      "requests.memory"            = "16Gi"
      "requests.ephemeral-storage" = "8Gi"
      "limits.cpu"                 = "8"
      "limits.memory"              = "16Gi"
      "limits.ephemeral-storage"   = "8Gi"
    }
  }
}

variable "nexo_workspace_image" {
  type    = string
  default = null
  validation {
    condition     = var.nexo_workspace_image == null || can(regex("^europe-west1-docker[.]pkg[.]dev/mov-dev19/nexo/nexo-workspace@sha256:[a-f0-9]{64}$", var.nexo_workspace_image))
    error_message = "El workspace requiere el digest de su imagen privada de Nexo."
  }
}

locals {
  workspace_api_principals = [
    "nexo-api@mov-dev19.iam.gserviceaccount.com",
    "114618150459490981558",
  ]
}

resource "kubernetes_manifest" "workspace_job_policy" {
  count = var.nexo_workspace_image == null && var.nexo_runner_image == null ? 0 : 1
  manifest = {
    apiVersion = "admissionregistration.k8s.io/v1"
    kind       = "ValidatingAdmissionPolicy"
    metadata   = { name = "nexo-workspace-jobs" }
    spec = {
      failurePolicy = "Fail"
      matchConstraints = {
        namespaceSelector = {
          matchLabels = { "kubernetes.io/metadata.name" = kubernetes_namespace_v1.workspace.metadata[0].name }
        }
        resourceRules = [{ apiGroups = ["batch"], apiVersions = ["v1"], operations = ["CREATE", "UPDATE"], resources = ["jobs"] }]
      }
      matchConditions = [{
        name       = "nexo-api"
        expression = "request.userInfo.username in ${jsonencode(local.workspace_api_principals)}${var.nexo_runner_image == null ? "" : " && !object.metadata.name.startsWith('nexo-f1-')"}"
      }]
      variables = [
        { name = "pod", expression = "object.spec.template.spec" },
        { name = "runner", expression = "variables.pod.containers[0]" },
      ]
      validations = [
        { expression = "variables.pod.runtimeClassName == 'gvisor' && variables.pod.serviceAccountName == 'nexo-workspace-runner' && variables.pod.automountServiceAccountToken == false && variables.pod.restartPolicy == 'Never'", message = "El workspace requiere su sandbox y no monta tokens." },
        { expression = "variables.pod.containers.size() == 1 && !has(variables.pod.initContainers) && !has(variables.pod.ephemeralContainers) && variables.runner.image == '${coalesce(var.nexo_workspace_image, "disabled")}' && !has(variables.runner.command) && !has(variables.runner.args)", message = "Solo se permite el runner fijado por digest sin sobreescribir su ejecución." },
        { expression = "variables.pod.volumes.size() == 1 && variables.pod.volumes.all(v, v.name == 'workspace' && has(v.emptyDir)) && !has(variables.pod.imagePullSecrets) && !has(variables.runner.envFrom) && variables.runner.env.size() == 1 && variables.runner.env.all(e, e.name == 'NEXO_PROJECT_INPUT' && !has(e.valueFrom))", message = "El runner solo recibe archivos de trabajo y volumen efímero." },
        { expression = "variables.runner.securityContext.readOnlyRootFilesystem == true && variables.runner.securityContext.allowPrivilegeEscalation == false && object.spec.activeDeadlineSeconds <= 180 && object.spec.ttlSecondsAfterFinished <= 120 && object.spec.backoffLimit == 0", message = "El workspace debe ser efímero y de raíz protegida." },
      ]
    }
  }
}

resource "kubernetes_manifest" "workspace_job_policy_binding" {
  count = var.nexo_workspace_image == null && var.nexo_runner_image == null ? 0 : 1
  manifest = {
    apiVersion = "admissionregistration.k8s.io/v1"
    kind       = "ValidatingAdmissionPolicyBinding"
    metadata   = { name = "nexo-workspace-jobs" }
    spec       = { policyName = kubernetes_manifest.workspace_job_policy[0].manifest.metadata.name, validationActions = ["Deny"] }
  }
}

resource "kubernetes_role_v1" "workspace_api" {
  count = var.nexo_workspace_image == null && var.nexo_runner_image == null ? 0 : 1
  metadata {
    name      = "nexo-workspace-api"
    namespace = kubernetes_namespace_v1.workspace.metadata[0].name
  }
  rule {
    api_groups = ["batch"]
    resources  = ["jobs"]
    verbs      = ["create", "get", "delete"]
  }
  rule {
    api_groups = [""]
    resources  = ["pods"]
    verbs      = ["list"]
  }
  rule {
    api_groups = [""]
    resources  = ["pods/log"]
    verbs      = ["get"]
  }
}

resource "kubernetes_role_binding_v1" "workspace_api" {
  count = var.nexo_workspace_image == null && var.nexo_runner_image == null ? 0 : 1
  metadata {
    name      = "nexo-workspace-api"
    namespace = kubernetes_namespace_v1.workspace.metadata[0].name
  }
  role_ref {
    api_group = "rbac.authorization.k8s.io"
    kind      = "Role"
    name      = kubernetes_role_v1.workspace_api[0].metadata[0].name
  }
  dynamic "subject" {
    for_each = local.workspace_api_principals
    content {
      api_group = "rbac.authorization.k8s.io"
      kind      = "User"
      name      = subject.value
    }
  }
  depends_on = [kubernetes_manifest.workspace_job_policy_binding, kubernetes_manifest.runner_job_policy_binding, kubernetes_network_policy_v1.workspace]
}
