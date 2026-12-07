import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { GoogleAuth } from 'google-auth-library'
import { z } from 'zod'
import { Problem } from './mission.ts'
import { runnerTraceEnv, traceHeaders } from './observability.ts'

const legacyNamespace = 'nexo-workspace'
export const workspaceNamespacePattern = /^(?:nexo-workspace|nexo-agente-[a-z0-9](?:[a-z0-9-]{0,49}[a-z0-9])?)$/
const resources = { cpu: '1', memory: '2Gi', 'ephemeral-storage': '1Gi' }
export const workspacePath = z.string().regex(/^(?:src\/[a-zA-Z0-9_-]+\.(?:jsx|js|css)|test\/app\.test\.js)$/)
export const workspaceFiles = z.record(workspacePath, z.string().trim().min(1).max(18_000)).refine(files =>
  Object.hasOwn(files, 'src/App.jsx') && Object.hasOwn(files, 'test/app.test.js') && Object.keys(files).length <= 12 &&
  Buffer.byteLength(JSON.stringify(files)) <= 24_000)
export type WorkspaceFiles = z.infer<typeof workspaceFiles>
const testFailureSchema = z.object({
  name: z.string().max(200), expected: z.string().max(300).nullable(), actual: z.string().max(300).nullable(), stack: z.string().max(500),
}).strict()
export type TestFailure = z.infer<typeof testFailureSchema>
const result = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(false), logs: z.string().max(4000), failures: z.array(testFailureSchema).max(24).optional() }).strict(),
  z.object({ ok: z.literal(true), html: z.string().min(1).max(350_000), logs: z.string().max(4000) }).strict(),
])
const knownStages = ['Archivos escritos. Compilando React sin red.', 'Compilación lista. Ejecutando las pruebas unitarias.']
const imagePattern = /^([a-z0-9-]+)-docker\.pkg\.dev\/([a-z][a-z0-9-]+)\/(?:nexo|nexo-agente)\/nexo-workspace@sha256:[a-f0-9]{64}$/

const safeReasons = new Set(['Unauthorized', 'Forbidden', 'Invalid', 'NotFound', 'AlreadyExists', 'Conflict',
  'TooManyRequests', 'BadRequest', 'ServiceUnavailable', 'InternalError', 'Timeout', 'ServerTimeout', 'PERMISSION_DENIED',
  'UNAUTHENTICATED', 'INVALID_ARGUMENT', 'RESOURCE_EXHAUSTED', 'SERVICE_DISABLED', 'ACCESS_TOKEN_SCOPE_INSUFFICIENT'])
const admissionPattern = /validatingadmissionpolicy|admission webhook|violates PodSecurity/i
const rbacPattern = /cannot (?:create|get|list|delete) (?:resource|path)/i
const safeMessages: [RegExp, string][] = [
  [/container\.clusters\.connect/i, 'Permiso mencionado: container.clusters.connect.'],
  [/container\.clusters\.get/i, 'Permiso mencionado: container.clusters.get.'],
  [/insufficient authentication scopes|ACCESS_TOKEN_SCOPE_INSUFFICIENT/i, 'Ámbitos OAuth insuficientes.'],
  [admissionPattern, 'La respuesta menciona una política de admisión.'],
  [rbacPattern, 'La respuesta menciona una denegación de autorización de Kubernetes.'],
  [/security policy|VPC Service Controls|SECURITY_POLICY_VIOLATED/i, 'La respuesta menciona una política de seguridad del perímetro.'],
  [/unauthorized|invalid authentication credentials|invalid bearer token/i, 'La respuesta menciona credenciales de autenticación no válidas.'],
]
const workspacePrincipal = 'nexo-api@mov-dev19.iam.gserviceaccount.com'
const admissionChecks = [
  [/El workspace requiere su sandbox/, 'sandbox'],
  [/Solo se permite el runner fijado/, 'runner'],
  [/El runner solo recibe archivos/, 'input'],
  [/El workspace debe ser efímero/, 'limits'],
] as const

export function gkeDiagnostic(response: { status?: unknown; data?: unknown } | undefined, namespace = legacyNamespace) {
  const status = typeof response?.status === 'number' && Number.isInteger(response.status) &&
    response.status >= 100 && response.status <= 599 ? response.status : null
  let data = response?.data
  if (typeof data === 'string' && data.length <= 16_384) {
    try { data = JSON.parse(data) } catch { data = { message: data } }
  }
  const body = data && typeof data === 'object' ? data as Record<string, unknown> : {}
  const inner = body.error && typeof body.error === 'object' ? body.error as Record<string, unknown> : body
  const errorDetails = Array.isArray(inner.details) ? inner.details.slice(0, 12) as { reason?: unknown }[] : []
  const reason = [inner.reason, ...errorDetails.map(item => item?.reason), inner.status]
    .find(value => typeof value === 'string' && safeReasons.has(value)) ?? null
  const raw = typeof inner.message === 'string' ? inner.message.slice(0, 16_384) : ''
  const match = /User "([^"]{1,512})" cannot (create|get|list|delete) resource "(jobs|pods|pods\/log)" in API group "(batch|)" in the namespace "([^"]{1,253})"/i.exec(raw)
  const principal = match?.[1]
  const detailsObject = inner.details && typeof inner.details === 'object' && !Array.isArray(inner.details)
    ? inner.details as Record<string, unknown> : undefined
  const target = detailsObject?.group === 'batch' && detailsObject.kind === 'jobs' ? 'batch/jobs'
    : match ? (match[3] === 'jobs' ? 'batch/jobs' : match[3].toLowerCase()) : null
  const check = admissionChecks.find(([pattern]) => pattern.test(raw))?.[1]
  const matched = safeMessages.find(([pattern]) => pattern.test(raw))
  const authorization = check || matched?.[0] === admissionPattern ? 'admission' : matched?.[0] === rbacPattern ? 'rbac' : null
  const details = authorization || target ? {
    authorization, target, ...(match ? {
      verb: match[2].toLowerCase(),
      namespace: match[5] === namespace ? namespace : 'other',
      principal: principal === workspacePrincipal ? 'expected' : principal === 'system:anonymous' ? 'anonymous'
        : /^\d{15,25}$/.test(principal ?? '') ? 'numeric' : principal?.endsWith('.iam.gserviceaccount.com') ? 'other_service_account' : 'other',
    } : {}), ...(check ? { admissionCheck: check } : {}),
  } : undefined
  const message = matched?.[1] ?? (typeof inner.message === 'string' ? 'Mensaje de GKE omitido por seguridad.' : null)
  return { status, reason, message, ...(details ? { details } : {}) }
}

export function workspaceJob(name: string, image: string, files: WorkspaceFiles, attachments?: import('./mission-inputs.ts').MissionInputs, namespace = legacyNamespace) {
  return {
    apiVersion: 'batch/v1', kind: 'Job', metadata: { name, namespace },
    spec: {
      backoffLimit: 0, activeDeadlineSeconds: 180, ttlSecondsAfterFinished: 120,
      template: { spec: {
        runtimeClassName: 'gvisor', restartPolicy: 'Never', serviceAccountName: namespace + '-runner', automountServiceAccountToken: false,
        securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, fsGroup: 1000, seccompProfile: { type: 'RuntimeDefault' } },
        containers: [{
          name: 'workspace', image, env: [{ name: 'NEXO_PROJECT_INPUT', value: JSON.stringify(attachments ? { files, attachments } : files) }, ...runnerTraceEnv()],
          securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } },
          resources: { requests: resources, limits: resources },
          volumeMounts: [{ name: 'workspace', mountPath: '/workspace' }],
        }],
        volumes: [{ name: 'workspace', emptyDir: { sizeLimit: '256Mi' } }],
      } },
    },
  }
}

export class Workspace {
  private auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] })
  private url?: string
  private image?: string
  private namespace: string
  constructor(endpoint?: string, image?: string, namespace = legacyNamespace, project = 'mov-dev19') {
    this.namespace = namespace
    const digestImage = image && imagePattern.exec(image)
    if (endpoint && digestImage && digestImage[2] === project && workspaceNamespacePattern.test(namespace) &&
      /^[a-z0-9-]+\.[a-z0-9-]+\.gke\.goog$/.test(endpoint) && endpoint.split('.')[1] === digestImage[1]) {
      this.url = 'https://' + endpoint
      this.image = image
    }
  }
  get available() { return !!this.url }
  private async request<T>(path: string, method: 'GET' | 'POST' | 'DELETE' = 'GET', data?: unknown, logs = false) {
    try {
      return (await this.auth.request<T>({ url: this.url + path, method, data, retry: false, timeout: 10_000, headers: traceHeaders(),
        ...(logs ? { responseType: 'text' } : {}) })).data
    } catch (error) {
      const diagnostic = gkeDiagnostic((error as { response?: { status?: number; data?: unknown } })?.response, this.namespace)
      const operation = logs ? 'read_pod_log' : method === 'POST' ? 'create_job' : method === 'DELETE' ? 'delete_job'
        : path.startsWith('/api/v1/') ? 'list_pods' : 'read_job'
      console.warn(JSON.stringify({ event: 'workspace.gke_request_failed', operation, ...diagnostic }))
      const { status } = diagnostic
      if (status === 403 && diagnostic.details?.authorization === 'rbac') {
        const suffix = diagnostic.details.principal === 'anonymous' ? ' La solicitud llegó como anónima.'
          : diagnostic.details.principal && diagnostic.details.principal !== 'expected' ? ' La identidad recibida no coincide con la esperada.' : ''
        throw new Problem(403, 'Kubernetes denegó el acceso del orquestador al workspace.' + suffix)
      }
      if (status === 403 && diagnostic.details?.authorization === 'admission') {
        throw new Problem(403, 'Una política de admisión de Kubernetes rechazó el workspace.')
      }
      if (status === 401 || status === 403) throw new Problem(403, 'GKE no autorizó al orquestador del workspace.')
      if (status === 409 || status === 429) throw new Problem(503, 'El workspace está ocupado.')
      throw new Problem(502, 'GKE no confirmó la operación del workspace.')
    }
  }
  async run(files: WorkspaceFiles, progress: (text: string) => void, attachments?: import('./mission-inputs.ts').MissionInputs): Promise<z.infer<typeof result>> {
    if (!this.available) throw new Problem(403, 'El workspace de desarrollo no está habilitado.')
    const name = 'nexo-build-' + randomUUID()
    const jobs = '/apis/batch/v1/namespaces/' + this.namespace + '/jobs'
    const pods = '/api/v1/namespaces/' + this.namespace + '/pods'
    let created = false
    let shown = 0
    const deadline = Date.now() + 196_000
    try {
      await this.request(jobs, 'POST', workspaceJob(name, this.image!, workspaceFiles.parse(files), attachments, this.namespace))
      created = true
      progress('Workspace efímero solicitado a GKE.\n')
      while (Date.now() < deadline) {
        const list = await this.request<{ items: { metadata: { name: string }; spec: { runtimeClassName?: string }; status?: { phase?: string } }[] }>(
          pods + '?labelSelector=' + encodeURIComponent('batch.kubernetes.io/job-name=' + name))
        const pod = list.items[0]
        if (pod && ['Running', 'Succeeded', 'Failed'].includes(pod.status?.phase ?? '')) {
          if (pod.spec.runtimeClassName !== 'gvisor') throw new Problem(502, 'No se confirmó el sandbox del workspace.')
          const raw = await this.request<string>(pods + '/' + encodeURIComponent(pod.metadata.name) + '/log?container=workspace&limitBytes=400000', 'GET', undefined, true)
          const lines = raw.trimEnd().split('\n')
          const stages = knownStages.filter(stage => lines.includes('NEXO_STAGE ' + stage))
          while (shown < stages.length) progress(stages[shown++] + '\n')
          if (pod.status?.phase !== 'Running') {
            const line = lines.findLast(line => line.startsWith('NEXO_RESULT '))
            if (!line) return { ok: false, logs: 'El workspace terminó sin resultado de compilación.' }
            const parsed = result.parse(JSON.parse(line.slice(12)))
            if (parsed.ok && pod.status?.phase !== 'Succeeded') return { ok: false, logs: 'El proceso de compilación no terminó correctamente.' }
            return parsed
          }
        }
        const job = await this.request<{ status?: { conditions?: { type: string; status: string }[] } }>(jobs + '/' + name)
        if (job.status?.conditions?.some(condition => condition.type === 'Failed' && condition.status === 'True')) {
          return { ok: false, logs: 'El workspace se quedó sin recursos o agotó su plazo.' }
        }
        await delay(3000)
      }
      throw new Problem(504, 'El workspace agotó su plazo.')
    } finally {
      if (created) await this.request(jobs + '/' + name, 'DELETE', { propagationPolicy: 'Background' }).catch(() => {})
    }
  }
}
