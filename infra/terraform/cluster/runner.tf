variable "nexo_runner_image" {
  type    = string
  default = null
  validation {
    condition     = var.nexo_runner_image == null || can(regex("^europe-west1-docker[.]pkg[.]dev/mov-dev19/nexo/nexo-runner@sha256:[a-f0-9]{64}$", var.nexo_runner_image))
    error_message = "Usa el digest de la imagen privada de nexo-runner."
  }
}

resource "kubernetes_service_account_v1" "runner" {
  metadata {
    name      = "nexo-runner"
    namespace = kubernetes_namespace_v1.workspace.metadata[0].name
    annotations = {
      "iam.gke.io/gcp-service-account" = "nexo-runner@mov-dev19.iam.gserviceaccount.com"
    }
  }
  automount_service_account_token = false
}

resource "kubernetes_network_policy_v1" "runner_egress" {
  metadata {
    name      = "nexo-runner-egress"
    namespace = kubernetes_namespace_v1.workspace.metadata[0].name
  }
  spec {
    pod_selector {
      match_labels = { app = "nexo-runner" }
    }
    policy_types = ["Egress"]
    egress {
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
          match_labels = { "kubernetes.io/metadata.name" = "nexo" }
        }
        pod_selector {
          match_expressions {
            key      = "app"
            operator = "In"
            values   = ["nexo-model-proxy", "nexo-search-proxy", "nexo-runner-api", "nexo-npm-proxy"]
          }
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
    metadata   = { name = "nexo-runner-jobs" }
    spec = {
      failurePolicy = "Fail"
      matchConstraints = {
        namespaceSelector = {
          matchLabels = { "kubernetes.io/metadata.name" = kubernetes_namespace_v1.workspace.metadata[0].name }
        }
        resourceRules = [{ apiGroups = ["batch"], apiVersions = ["v1"], operations = ["CREATE", "UPDATE"], resources = ["jobs"] }]
      }
      matchConditions = [{
        name       = "runner-job"
        expression = "object.metadata.name.startsWith('nexo-f1-') || (has(object.spec.template.spec.serviceAccountName) && object.spec.template.spec.serviceAccountName == 'nexo-runner') || (has(object.spec.template.metadata.labels) && 'app' in object.spec.template.metadata.labels && object.spec.template.metadata.labels.app == 'nexo-runner')"
      }]
      variables = [
        { name = "pod", expression = "object.spec.template.spec" },
        { name = "runner", expression = "variables.pod.containers[0]" },
      ]
      validations = [
        { expression = "variables.pod.runtimeClassName == 'gvisor' && variables.pod.serviceAccountName == 'nexo-runner' && variables.pod.automountServiceAccountToken == false && variables.pod.restartPolicy == 'Never'", message = "El agente requiere su sandbox y su cuenta dedicada." },
        { expression = "variables.pod.containers.size() == 1 && !has(variables.pod.initContainers) && !has(variables.pod.ephemeralContainers) && variables.runner.image == '${var.nexo_runner_image}' && !has(variables.runner.command) && !has(variables.runner.args)", message = "El agente requiere la imagen fijada por digest." },
        { expression = "variables.pod.volumes.all(v, v.name in ['work', 'tmp'] && has(v.emptyDir)) && !has(variables.pod.imagePullSecrets) && !has(variables.runner.envFrom) && variables.runner.env.all(e, !has(e.valueFrom) && e.name in ['USER_ID', 'MISSION_ID', 'NEXO_RUNNER_SEQ', 'NEXO_RUNNER_MODEL', 'GOOGLE_CLOUD_PROJECT', 'NEXO_FIRESTORE_DATABASE', 'NEXO_COLLECTION_PREFIX', 'NEXO_RUNNER_STORE_URL', 'NEXO_RUNNER_ARTIFACT_BUCKET', 'NEXO_RUNNER_TOKEN', 'NPM_REGISTRY'])", message = "El agente no admite secretos de Kubernetes ni credenciales de terceros." },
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
    metadata   = { name = "nexo-runner-jobs" }
    spec       = { policyName = kubernetes_manifest.runner_job_policy[0].manifest.metadata.name, validationActions = ["Deny"] }
  }
}
