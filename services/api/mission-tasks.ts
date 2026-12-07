import { GoogleAuth } from 'google-auth-library'
import type { Mission } from './mission.ts'
import { traceHeaders } from './observability.ts'

export class MissionTasks {
  private auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' })
  private env: NodeJS.ProcessEnv
  constructor(env: NodeJS.ProcessEnv = process.env) { this.env = env }
  async enqueue(m: Pick<Mission, 'id' | 'events' | 'nextRunAt' | 'lease'>) {
    const queue = this.env.NEXO_MISSION_QUEUE
    const service = this.env.NEXO_SERVICE_URL
    const identity = this.env.NEXO_TASK_INVOKER
    if (!queue || !service || !identity || m.nextRunAt === null || m.lease) return
    const client = await this.auth.getClient()
    try {
      await client.request({ method: 'POST', url: 'https://cloudtasks.googleapis.com/v2/' + queue + '/tasks', timeout: 4000, retry: false, data: {
        task: {
          name: queue + '/tasks/' + m.id + '-' + m.events.length,
          scheduleTime: new Date(Math.max(Date.now(), m.nextRunAt)).toISOString(),
          dispatchDeadline: '350s',
          httpRequest: {
            url: service + '/internal/mission', httpMethod: 'POST', headers: { 'Content-Type': 'application/json', ...traceHeaders() },
            body: Buffer.from(JSON.stringify({ id: m.id })).toString('base64'),
            oidcToken: { serviceAccountEmail: identity, audience: this.env.NEXO_CALLBACKS_OIDC_AUDIENCE || service },
          },
        },
      } })
    } catch (error) {
      if (!(error instanceof Error && 'status' in error && error.status === 409)) throw error
    }
  }
}
