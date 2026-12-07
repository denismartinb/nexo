import { GoogleAuth } from 'google-auth-library'
import type { RunnerLaunch } from '@nexo/contracts'
import type { Config } from './config.ts'
import { Problem } from './mission.ts'
import type { F1Mission } from './runner-store.ts'

const status = (error: unknown) => (error as { response?: { status?: number } })?.response?.status
function jobFailure(operation: string, error: unknown) {
  const failure = error as { code?: string; response?: { data?: { reason?: string; error?: { details?: { reason?: string }[] } } } }
  const reason = failure.response?.data?.error?.details?.find(detail => detail.reason)?.reason ?? failure.response?.data?.reason ?? failure.code
  console.warn(JSON.stringify({ event: 'runner.gke_job_failed', operation, status: status(error) ?? null,
    reason: typeof reason === 'string' && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(reason) ? reason : null }))
}
export const runnerJobName = (id: string, seq: number) => 'nexo-agente-f1-' + id.slice(0, 32) + '-' + seq

export function buildRunnerJob(mission: F1Mission, config: Config) {
  const { env } = config
  const name = runnerJobName(mission.id, mission.launchSeq)
  const inputs = {
    USER_ID: mission.userId, MISSION_ID: mission.id, NEXO_RUNNER_SEQ: String(mission.launchSeq), NEXO_RUNNER_MODEL: mission.model,
    ...(env.NEXO_RUNNER_STORE_URL ? { NEXO_RUNNER_STORE_URL: env.NEXO_RUNNER_STORE_URL } : {}),
    ...(env.NEXO_RUNNER_PROXY_CA ? { NEXO_RUNNER_PROXY_CA: env.NEXO_RUNNER_PROXY_CA } : {}),
    ...(env.NPM_REGISTRY ? { NPM_REGISTRY: env.NPM_REGISTRY } : {}),
    ...(mission.jobToken ? { NEXO_RUNNER_TOKEN: mission.jobToken } : {}),
    ...(mission.model === 'scripted' && config.scriptedRemote ? {
      NEXO_RUNNER_ALLOW_SCRIPTED_REMOTE: '1', NEXO_COLLECTION_PREFIX: env.NEXO_COLLECTION_PREFIX,
    } : {}),
  }
  // Chromium/Lighthouse necesitan CPU suficiente: una cuota fraccionaria distorsiona la verificación.
  const resources = { cpu: '2', memory: '4Gi', 'ephemeral-storage': '2Gi' }
  return {
    apiVersion: 'batch/v1', kind: 'Job', metadata: { name, namespace: env.NEXO_RUNNER_NAMESPACE, labels: { app: 'nexo-agente-runner' } },
    spec: {
      backoffLimit: 0, activeDeadlineSeconds: 21600, ttlSecondsAfterFinished: 300,
      // Autopilot admite Jobs prolongados sin retirarlos para reducir nodos.
      // https://cloud.google.com/kubernetes-engine/docs/how-to/extended-duration-pods
      template: { metadata: { labels: { app: 'nexo-agente-runner' },
        annotations: { 'cluster-autoscaler.kubernetes.io/safe-to-evict': 'false' } }, spec: {
        runtimeClassName: 'gvisor', restartPolicy: 'Never', serviceAccountName: 'nexo-agente-runner',
        automountServiceAccountToken: false, terminationGracePeriodSeconds: 20,
        securityContext: { runAsNonRoot: true, runAsUser: 1000, runAsGroup: 1000, fsGroup: 1000, seccompProfile: { type: 'RuntimeDefault' } },
        containers: [{
          name: 'runner', image: env.NEXO_RUNNER_IMAGE,
          env: Object.entries(inputs).map(([name, value]) => ({ name, value })),
          securityContext: { allowPrivilegeEscalation: false, readOnlyRootFilesystem: true, capabilities: { drop: ['ALL'] } },
          resources: { requests: resources, limits: resources },
          volumeMounts: [{ name: 'work', mountPath: '/work' }, { name: 'tmp', mountPath: '/tmp' }],
        }],
        volumes: [{ name: 'work', emptyDir: { sizeLimit: '768Mi' } }, { name: 'tmp', emptyDir: { sizeLimit: '1Gi' } }],
      } },
    },
  }
}

export interface RunnerJobs {
  enqueue(launch: RunnerLaunch, scheduledAt?: number): Promise<void>
  enqueueWake?(launch: RunnerLaunch, wakeAt: number): Promise<void>
  create(mission: F1Mission): Promise<void>
  delete(id: string, seq: number): Promise<boolean>
}

export class CloudRunnerJobs implements RunnerJobs {
  private auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] })
  private config: Config
  constructor(config: Config) { this.config = config }

  async enqueue(launch: RunnerLaunch, scheduledAt?: number) {
    await this.enqueueTask(launch, undefined, scheduledAt)
  }

  async enqueueWake(launch: RunnerLaunch, wakeAt: number) {
    await this.enqueueTask(launch, wakeAt)
  }

  private async enqueueTask(launch: RunnerLaunch, wakeAt?: number, scheduledAt = wakeAt) {
    const { NEXO_RUNNER_QUEUE: queue, NEXO_SERVICE_URL: service, NEXO_TASK_INVOKER: identity,
      NEXO_CALLBACKS_OIDC_AUDIENCE: audience } = this.config.env
    if (!queue || !service || !identity) throw new Problem(503, 'El arranque de misiones no está configurado.')
    try {
      await this.auth.request({ method: 'POST', url: 'https://cloudtasks.googleapis.com/v2/' + queue + '/tasks',
        retry: false, timeout: 6000, data: { task: {
          name: queue + '/tasks/' + launch.missionId + '-' + launch.seq + (wakeAt === undefined ? '' : '-wake'),
          ...(scheduledAt === undefined ? {} : { scheduleTime: new Date(scheduledAt).toISOString() }),
          httpRequest: {
            url: service + '/internal/runner/start', httpMethod: 'POST', headers: { 'Content-Type': 'application/json' },
            body: Buffer.from(JSON.stringify(wakeAt === undefined ? launch : { ...launch, wakeAt })).toString('base64'),
            oidcToken: { serviceAccountEmail: identity, audience: audience ?? service },
          },
        } } })
    } catch (error) {
      if (status(error) !== 409) throw new Problem(503, 'No se pudo encolar el arranque de la misión.')
    }
  }

  private endpoint() {
    const host = this.config.env.NEXO_RUNNER_ENDPOINT
    if (!host || !/^[a-z0-9-]+\.[a-z0-9-]+\.gke\.goog$/.test(host)) throw new Problem(503, 'El clúster del agente no está configurado.')
    return 'https://' + host + '/apis/batch/v1/namespaces/' + this.config.env.NEXO_RUNNER_NAMESPACE + '/jobs'
  }

  async create(mission: F1Mission) {
    if (mission.model === 'scripted' && !this.config.scriptedRemote)
      throw new Problem(503, 'Scripted remoto no habilitado.')
    const image = this.config.env.NEXO_RUNNER_IMAGE
    if (!image || !/^[a-z0-9-]+-docker\.pkg\.dev\/[a-z0-9-]+\/[a-z0-9-]+\/nexo-runner@sha256:[a-f0-9]{64}$/.test(image))
      throw new Problem(503, 'La imagen del agente no está configurada.')
    const url = this.endpoint()
    try {
      await this.auth.request({ url, method: 'POST', data: buildRunnerJob(mission, this.config), retry: false, timeout: 10_000 })
    } catch (error) {
      if (status(error) !== 409) {
        jobFailure('create', error)
        throw new Problem(503, 'El clúster no pudo iniciar la misión.')
      }
    }
  }

  async delete(id: string, seq: number) {
    const url = this.endpoint() + '/' + runnerJobName(id, seq)
    try {
      await this.auth.request({ url, method: 'DELETE', data: { propagationPolicy: 'Foreground' }, retry: false, timeout: 10_000 })
      await this.auth.request({ url, method: 'GET', retry: false, timeout: 10_000 })
      return false
    } catch (error) {
      if (status(error) === 404) return true
      jobFailure('delete', error)
      throw new Problem(503, 'El clúster no confirmó la retirada del agente.')
    }
  }
}
