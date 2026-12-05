import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { GoogleAuth } from 'google-auth-library'
import { z } from 'zod'
import { Problem } from './mission.ts'

const namespace = 'nexo-workspace'
const resources = { cpu: '1', memory: '2Gi', 'ephemeral-storage': '1Gi' }
const path = z.string().regex(/^(?:src\/[a-zA-Z0-9_-]+\.(?:jsx|js|css)|test\/app\.test\.js)$/)
export const workspaceFiles = z.record(path, z.string().trim().min(1).max(18_000)).refine(files =>
  Object.hasOwn(files, 'src/App.jsx') && Object.hasOwn(files, 'test/app.test.js') && Object.keys(files).length <= 12 &&
  Buffer.byteLength(JSON.stringify(files)) <= 24_000)
export type WorkspaceFiles = z.infer<typeof workspaceFiles>
const result = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(false), logs: z.string().max(4000) }).strict(),
  z.object({ ok: z.literal(true), html: z.string().min(1).max(350_000), logs: z.string().max(4000) }).strict(),
])
const knownStages = ['Archivos escritos. Compilando React sin red.', 'Compilación lista. Ejecutando las pruebas unitarias.']
const imagePattern = /^europe-west1-docker\.pkg\.dev\/mov-dev19\/nexo\/nexo-workspace@sha256:[a-f0-9]{64}$/

export function workspaceJob(name: string, image: string, files: WorkspaceFiles) {
  return {
    apiVersion: 'batch/v1', kind: 'Job', metadata: { name, namespace },
    spec: {
      backoffLimit: 0, activeDeadlineSeconds: 180, ttlSecondsAfterFinished: 120,
      template: { spec: {
        runtimeClassName: 'gvisor', restartPolicy: 'Never', serviceAccountName: 'nexo-workspace-runner', automountServiceAccountToken: false,
        securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, fsGroup: 1000, seccompProfile: { type: 'RuntimeDefault' } },
        containers: [{
          name: 'workspace', image, env: [{ name: 'NEXO_PROJECT_INPUT', value: JSON.stringify(files) }],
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
  constructor(endpoint?: string, image?: string) {
    if (endpoint && image && /^[a-z0-9-]+\.europe-west1\.gke\.goog$/.test(endpoint) && imagePattern.test(image)) {
      this.url = 'https://' + endpoint
      this.image = image
    }
  }
  get available() { return !!this.url }
  private async request<T>(path: string, method: 'GET' | 'POST' | 'DELETE' = 'GET', data?: unknown, logs = false) {
    try {
      return (await this.auth.request<T>({ url: this.url + path, method, data, retry: false, timeout: 10_000,
        ...(logs ? { responseType: 'text' } : {}) })).data
    } catch (error) {
      const status = (error as { response?: { status?: number } })?.response?.status
      if (status === 401 || status === 403) throw new Problem(403, 'GKE no autorizó al orquestador del workspace.')
      if (status === 409 || status === 429) throw new Problem(503, 'El workspace está ocupado.')
      throw new Problem(502, 'GKE no confirmó la operación del workspace.')
    }
  }
  async run(files: WorkspaceFiles, progress: (text: string) => void): Promise<z.infer<typeof result>> {
    if (!this.available) throw new Problem(403, 'El workspace de desarrollo no está habilitado.')
    const name = 'nexo-build-' + randomUUID()
    const jobs = '/apis/batch/v1/namespaces/' + namespace + '/jobs'
    const pods = '/api/v1/namespaces/' + namespace + '/pods'
    let created = false
    let shown = 0
    const deadline = Date.now() + 196_000
    try {
      await this.request(jobs, 'POST', workspaceJob(name, this.image!, workspaceFiles.parse(files)))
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
