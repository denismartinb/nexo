# Reserva caliente del Runner (decisión de Denis, 8-dic-2026: opción 3, «en horario»).
#
# En Autopilot cada misión es un Job con gVisor de 2 vCPU y 4 GiB. Si no hay un nodo con hueco, Autopilot crea uno y la
# misión espera 58-90 s (diagnóstico de la tanda 1). Aquí un pod de relleno de prioridad negativa ocupa ese hueco en
# horario: cuando llega una misión, el planificador lo expulsa al momento, la misión arranca en el nodo ya listo (y con
# la imagen ya descargada, porque el relleno usa la misma) y Autopilot pide otro nodo para el relleno en segundo plano.
#
# Fuera de horario la reserva baja a 0 y no cuesta nada. Dos CronJob la suben y la bajan; usan la misma imagen del
# Runner (Node) y la API de Kubernetes con su propia cuenta, que solo puede escalar este Deployment.
# Se activa con `nexo_runner_warm` (null = apagada). Vive en su propio espacio de nombres para no consumir la cuota de
# Jobs del Runner ni pasar por su política de admisión.

variable "nexo_runner_warm" {
  type = object({
    start     = optional(string, "0 8 * * *")
    stop      = optional(string, "0 23 * * *")
    time_zone = optional(string, "Europe/Madrid")
    replicas  = optional(number, 1)
  })
  default = null
  validation {
    condition     = var.nexo_runner_warm == null || try(var.nexo_runner_warm.replicas >= 1 && var.nexo_runner_warm.replicas <= 2, false)
    error_message = "La reserva caliente admite 1 o 2 huecos."
  }
}

locals {
  runner_warm = var.nexo_runner_warm != null && var.nexo_runner_image != null
  # Mismo tamaño que el Job del Runner (services/api/runner-jobs.ts): el hueco reservado es exactamente el de una misión.
  runner_warm_resources = { cpu = "2", memory = "4Gi", "ephemeral-storage" = "2Gi" }
  runner_warm_ns        = "nexo-agente-capacidad"
  runner_warm_security = {
    runAsNonRoot             = true
    runAsUser                = 1000
    allowPrivilegeEscalation = false
    readOnlyRootFilesystem   = true
    capabilities             = { drop = ["ALL"] }
    seccompProfile           = { type = "RuntimeDefault" }
  }
  # Escala el Deployment con la cuenta del pod. Sin dependencias: Node 24 trae fetch.
  runner_warm_scale = <<-EOT
    const fs = require('node:fs')
    const token = fs.readFileSync('/var/run/secrets/kubernetes.io/serviceaccount/token', 'utf8')
    const url = 'https://' + process.env.KUBERNETES_SERVICE_HOST + ':' + process.env.KUBERNETES_SERVICE_PORT +
      '/apis/apps/v1/namespaces/${local.runner_warm_ns}/deployments/nexo-agente-runner-reserva/scale'
    fetch(url, { method: 'PATCH', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/merge-patch+json' },
      body: JSON.stringify({ spec: { replicas: Number(process.env.REPLICAS) } }) })
      .then(r => { console.log(JSON.stringify({ event: 'runner.warm_scaled', replicas: Number(process.env.REPLICAS), status: r.status })); process.exit(r.ok ? 0 : 1) })
      .catch(e => { console.error(String(e)); process.exit(1) })
  EOT
}

resource "kubernetes_namespace_v1" "runner_warm" {
  count = local.runner_warm ? 1 : 0
  metadata {
    name   = local.runner_warm_ns
    labels = { "pod-security.kubernetes.io/enforce" = "restricted" }
  }
}

resource "kubernetes_priority_class_v1" "runner_warm" {
  count = local.runner_warm ? 1 : 0
  metadata { name = "nexo-agente-reserva" }
  value             = -10
  preemption_policy = "Never"
  global_default    = false
  description       = "Relleno que guarda hueco para el Runner; cualquier misión lo expulsa."
}

resource "kubernetes_deployment_v1" "runner_warm" {
  count = local.runner_warm ? 1 : 0
  metadata {
    name      = "nexo-agente-runner-reserva"
    namespace = kubernetes_namespace_v1.runner_warm[0].metadata[0].name
    labels    = { app = "nexo-agente-runner-reserva" }
  }
  spec {
    # Lo mueven los CronJob; Terraform no lo pisa en cada apply.
    replicas = 0
    selector { match_labels = { app = "nexo-agente-runner-reserva" } }
    template {
      metadata { labels = { app = "nexo-agente-runner-reserva" } }
      spec {
        priority_class_name              = kubernetes_priority_class_v1.runner_warm[0].metadata[0].name
        runtime_class_name               = "gvisor"
        automount_service_account_token  = false
        termination_grace_period_seconds = 0
        enable_service_links             = false
        container {
          name    = "reserva"
          image   = var.nexo_runner_image
          command = ["node", "-e", "setInterval(() => {}, 3600000)"]
          resources {
            requests = local.runner_warm_resources
            limits   = local.runner_warm_resources
          }
          security_context {
            run_as_non_root            = true
            run_as_user                = 1000
            allow_privilege_escalation = false
            read_only_root_filesystem  = true
            capabilities { drop = ["ALL"] }
            seccomp_profile { type = "RuntimeDefault" }
          }
        }
      }
    }
  }
  wait_for_rollout = false
  lifecycle { ignore_changes = [spec[0].replicas] }
}

resource "kubernetes_service_account_v1" "runner_warm" {
  count = local.runner_warm ? 1 : 0
  metadata {
    name      = "nexo-agente-reserva-horario"
    namespace = kubernetes_namespace_v1.runner_warm[0].metadata[0].name
  }
  automount_service_account_token = false
}

resource "kubernetes_role_v1" "runner_warm" {
  count = local.runner_warm ? 1 : 0
  metadata {
    name      = "nexo-agente-reserva-horario"
    namespace = kubernetes_namespace_v1.runner_warm[0].metadata[0].name
  }
  rule {
    api_groups     = ["apps"]
    resources      = ["deployments/scale"]
    resource_names = ["nexo-agente-runner-reserva"]
    verbs          = ["get", "patch"]
  }
}

resource "kubernetes_role_binding_v1" "runner_warm" {
  count = local.runner_warm ? 1 : 0
  metadata {
    name      = "nexo-agente-reserva-horario"
    namespace = kubernetes_namespace_v1.runner_warm[0].metadata[0].name
  }
  role_ref {
    api_group = "rbac.authorization.k8s.io"
    kind      = "Role"
    name      = kubernetes_role_v1.runner_warm[0].metadata[0].name
  }
  subject {
    kind      = "ServiceAccount"
    name      = kubernetes_service_account_v1.runner_warm[0].metadata[0].name
    namespace = kubernetes_namespace_v1.runner_warm[0].metadata[0].name
  }
}

resource "kubernetes_manifest" "runner_warm_schedule" {
  for_each = local.runner_warm ? {
    subir = { schedule = var.nexo_runner_warm.start, replicas = var.nexo_runner_warm.replicas }
    bajar = { schedule = var.nexo_runner_warm.stop, replicas = 0 }
  } : {}
  manifest = {
    apiVersion = "batch/v1"
    kind       = "CronJob"
    metadata   = { name = "nexo-agente-reserva-${each.key}", namespace = local.runner_warm_ns }
    spec = {
      schedule                   = each.value.schedule
      timeZone                   = var.nexo_runner_warm.time_zone
      concurrencyPolicy          = "Forbid"
      startingDeadlineSeconds    = 3600
      successfulJobsHistoryLimit = 1
      failedJobsHistoryLimit     = 3
      jobTemplate = {
        spec = {
          backoffLimit            = 3
          activeDeadlineSeconds   = 300
          ttlSecondsAfterFinished = 3600
          template = {
            spec = {
              serviceAccountName           = kubernetes_service_account_v1.runner_warm[0].metadata[0].name
              automountServiceAccountToken = true
              restartPolicy                = "Never"
              containers = [{
                name    = "escala"
                image   = var.nexo_runner_image
                command = ["node", "-e", local.runner_warm_scale]
                env = [{ name = "REPLICAS", value = tostring(each.value.replicas) },
                { name = "NODE_EXTRA_CA_CERTS", value = "/var/run/secrets/kubernetes.io/serviceaccount/ca.crt" }]
                resources       = { requests = { cpu = "250m", memory = "256Mi" }, limits = { cpu = "250m", memory = "256Mi" } }
                securityContext = local.runner_warm_security
              }]
            }
          }
        }
      }
    }
  }
  depends_on = [kubernetes_role_binding_v1.runner_warm]
}
