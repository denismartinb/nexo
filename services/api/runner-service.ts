import { createHash, randomUUID } from 'node:crypto'
import type { AttentionItem, MissionEvent, MissionMessage, MissionQuality, MissionSummary, RunnerLaunch } from '@nexo/contracts'
import { eachConcurrent } from './concurrency.ts'
import { qualityModels, type Config } from './config.ts'
import { Problem } from './mission.ts'
import { CloudRunnerJobs, type RunnerJobs } from './runner-jobs.ts'
import { eventKey, RunnerStore, type DailyUsage, type F1Mission, type RunnerTransaction, type StoredAttention } from './runner-store.ts'

const day = 86_400_000
const stale = 180_000
const active = (mission: F1Mission) => mission.state === 'queued' || mission.state === 'running'
type WithoutBase<E> = E extends MissionEvent ? Omit<E, 'seq' | 'at' | 'missionId'> : never
export type EventInput = WithoutBase<MissionEvent>

export function runnerSummary(mission: F1Mission): MissionSummary {
  const { id, title, state, statusPhrase, attentionCount, origin, createdAt, updatedAt } = mission
  return { id, title, state, ...(statusPhrase ? { statusPhrase } : {}), attentionCount, origin, createdAt, updatedAt }
}

export class RunnerService {
  readonly store: RunnerStore
  readonly missionBudget: number
  readonly dailyBudget: number
  private jobs: RunnerJobs
  private now: () => number
  constructor(config: Config, jobs?: RunnerJobs, now = Date.now) {
    this.store = new RunnerStore(config)
    this.missionBudget = Number(config.env.NEXO_RUNNER_MISSION_BUDGET_CENTS)
    this.dailyBudget = Number(config.env.NEXO_RUNNER_DAILY_BUDGET_CENTS)
    this.now = now
    this.jobs = jobs ?? (config.memoryMode ? {
      enqueue: launch => this.start(launch), create: async () => {}, delete: async () => true,
    } : new CloudRunnerJobs(config))
  }

  async read(uid: string, id: string) { return this.store.get<F1Mission>(this.store.mission(uid, id)) }

  async change<T>(uid: string, id: string, update: (tx: RunnerTransaction, m: F1Mission, path: string, at: number) => Promise<T>) {
    return this.store.change(async tx => {
      const path = this.store.mission(uid, id)
      const m = await tx.get<F1Mission>(path)
      if (!m) throw new Problem(404, 'Misión inexistente.')
      const result = await update(tx, m, path, this.now())
      tx.set(path, m)
      return result
    })
  }

  emit(tx: RunnerTransaction, path: string, mission: F1Mission, at: number, input: EventInput) {
    const event = { ...input, missionId: mission.id, at, seq: ++mission.eventSeq } as MissionEvent
    tx.set(path + '/events/' + eventKey(event.seq), event)
    mission.updatedAt = at
    return event
  }

  private nextLaunch(m: F1Mission, at: number) {
    m.launchSeq++
    m.state = 'queued'
    m.heartbeatAt = m.updatedAt = at
  }

  private async schedule(m: F1Mission) {
    if (m.state === 'queued') await this.jobs.enqueue({ userId: m.userId, missionId: m.id, seq: m.launchSeq })
  }

  async create(uid: string, key: string, input: { goal: string; quality: MissionQuality; attachments: string[]; projectId?: string }) {
    const id = createHash('sha256').update(JSON.stringify([uid, key])).digest('hex')
    const path = this.store.mission(uid, id)
    const m = await this.store.change(async tx => {
      const current = await tx.get<F1Mission>(path)
      if (current) {
        if (current.goal !== input.goal || (current.requestedQuality ?? current.quality) !== input.quality || current.projectId !== input.projectId ||
          JSON.stringify(current.attachments) !== JSON.stringify(input.attachments)) throw new Problem(409, 'Esa clave ya corresponde a otra solicitud.')
        return current
      }
      const at = this.now()
      const mission: F1Mission = {
        ...input, id, userId: uid, title: input.goal.slice(0, 100), origin: 'user', state: 'queued',
        model: qualityModels[input.quality], attentionCount: 0, createdAt: at, updatedAt: at, heartbeatAt: at,
        launchSeq: 1, eventSeq: 0, progressSeq: 0, restartCount: 0,
        usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0, costCents: 0, budgetCents: this.missionBudget },
      }
      tx.set(path, mission)
      return mission
    })
    await this.schedule(m)
    return m
  }

  private async cleanup(m: F1Mission) {
    const seq = m.deleteSeq
    if (!seq || !await this.jobs.delete(m.id, seq)) return seq === undefined
    await this.change(m.userId, m.id, async (_tx, current) => { if (current.deleteSeq === seq) delete current.deleteSeq })
    return true
  }

  async start(launch: RunnerLaunch) {
    const m = await this.read(launch.userId, launch.missionId)
    if (!m || !active(m) || m.launchSeq !== launch.seq || m.startedSeq === launch.seq) return
    if (!await this.cleanup(m)) throw new Problem(503, 'La ejecución anterior aún está terminando.')
    const latest = await this.read(m.userId, m.id)
    if (!latest || !active(latest) || latest.launchSeq !== launch.seq || latest.startedSeq === launch.seq) return
    await this.jobs.create(latest)
    const keep = await this.change(m.userId, m.id, async (_tx, current, _path, at) => {
      if (current.launchSeq !== launch.seq || !active(current)) return false
      if (current.startedSeq !== launch.seq) {
        current.startedSeq = launch.seq
        if (current.state === 'queued') { current.state = 'running'; current.heartbeatAt = current.updatedAt = at }
      }
      return true
    })
    if (!keep) await this.jobs.delete(m.id, launch.seq)
  }

  async message(uid: string, id: string, input: { text: string; attachments: string[] }) {
    const messageId = randomUUID()
    const { m, message } = await this.change(uid, id, async (tx, m, path, at) => {
      if (m.state === 'cancelled') throw new Problem(409, 'La misión está cancelada.')
      if ((await tx.children<StoredAttention>(path + '/attention', 'state', 'open')).some(item => item.budgetScope))
        throw new Problem(429, 'Amplía el presupuesto antes de continuar.')
      const message: MissionMessage = { ...input, id: messageId, role: 'user', createdAt: at }
      tx.set(path + '/messages/' + message.id, message)
      this.emit(tx, path, m, at, { type: 'message.completed', messageId, role: 'user', text: message.text })
      if (!active(m)) { m.restartCount = 0; this.nextLaunch(m, at) }
      return { m, message }
    })
    await this.schedule(m)
    return message
  }

  async control(uid: string, id: string, action: 'pause' | 'resume' | 'cancel' | 'retry') {
    const m = await this.change(uid, id, async (tx, m, path, at) => {
      if (action === 'pause' || action === 'cancel') {
        const state = action === 'pause' ? 'paused' : 'cancelled'
        if (m.state === state) return m
        if (m.state === 'cancelled' || m.state === 'completed') throw new Problem(409, 'La misión ya ha terminado.')
        if (active(m)) m.deleteSeq ??= m.launchSeq
        m.state = state
        if (action === 'pause') this.emit(tx, path, m, at, { type: 'mission.paused', reason: 'user' })
        else {
          const items = await tx.children<StoredAttention>(path + '/attention', 'state', 'open')
          for (const item of items) tx.set(path + '/attention/' + item.id, { ...item, state: 'expired' })
          m.attentionCount = 0
          delete m.attentionSweepAt
          this.emit(tx, path, m, at, { type: 'mission.cancelled' })
        }
        return m
      }
      if (m.state === 'queued') return m
      if (action === 'resume' ? m.state !== 'paused' : m.state !== 'failed') throw new Problem(409, 'La misión no se puede reanudar en este estado.')
      if ((await tx.children<StoredAttention>(path + '/attention', 'state', 'open')).some(item => item.budgetScope))
        throw new Problem(429, 'Amplía el presupuesto antes de continuar.')
      m.restartCount = 0
      this.nextLaunch(m, at)
      return m
    })
    await this.cleanup(m)
    await this.schedule(m)
    return m
  }

  openAttention(tx: RunnerTransaction, path: string, m: F1Mission, at: number, item: StoredAttention) {
    tx.set(path + '/attention/' + item.id, item)
    tx.set(this.store.user(m.userId) + '/attention/' + item.id, { missionId: m.id })
    m.attentionCount++
    m.attentionSweepAt = Math.min(m.attentionSweepAt ?? Infinity, at + day)
    m.state = 'waiting_user'
    this.emit(tx, path, m, at, { type: 'attention.requested', item })
  }

  async attention(uid: string) {
    const missions = await this.store.list<F1Mission>(this.store.missions(uid), [{ field: 'attentionCount', op: '>', value: 0 }])
    const items = await Promise.all(missions.map(m => this.store.list<AttentionItem>(
      this.store.mission(uid, m.id) + '/attention', [{ field: 'state', op: '==', value: 'open' }])))
    return items.flat().sort((a, b) => b.createdAt - a.createdAt)
  }

  async resolve(uid: string, id: string, input: { choice: string; edit?: string; remember?: boolean }) {
    const link = await this.store.get<{ missionId: string }>(this.store.user(uid) + '/attention/' + id)
    const missionId = link?.missionId ?? (await this.attention(uid)).find(item => item.id === id)?.missionId
    if (!missionId) throw new Problem(404, 'Elemento inexistente.')
    const { item, m } = await this.change(uid, missionId, async (tx, m, path, at) => {
      const location = path + '/attention/' + id
      const item = await tx.get<StoredAttention>(location)
      if (!item) throw new Problem(404, 'Elemento inexistente.')
      if (item.state === 'resolved' && item.resolution?.choice === input.choice && item.resolution.edit === input.edit) return { item, m }
      if (item.state !== 'open' || !item.options.some(option => option.id === input.choice))
        throw new Problem(409, 'La opción no está disponible.')
      if (input.edit !== undefined && !(item.preview?.type === 'text' && item.preview.editable))
        throw new Problem(400, 'Este contenido no se puede editar.')
      if (input.remember && (item.kind !== 'approval' || !item.action || !['approve', 'edit'].includes(input.choice)))
        throw new Problem(400, 'Solo puedes recordar una acción aprobada.')
      if (input.remember && item.action) {
        const action = item.action
        const risks = [...action.risks].sort()
        const policyId = createHash('sha256').update(JSON.stringify([action.verb, action.target, risks])).digest('hex')
        tx.set(this.store.user(uid) + '/policies/' + policyId, { id: policyId, verb: action.verb, target: action.target, risks, createdAt: at })
      }
      if (item.budgetScope === 'mission') m.usage.budgetCents += this.missionBudget
      if (item.budgetScope === 'daily') {
        const dailyPath = this.dailyPath(uid, at)
        const usage = await tx.get<DailyUsage>(dailyPath) ?? { costCents: 0, extraCents: 0 }
        tx.set(dailyPath, { ...usage, extraCents: usage.extraCents + this.dailyBudget })
      }
      const resolution = { choice: input.choice, ...(input.edit !== undefined ? { edit: input.edit } : {}), by: 'user' as const }
      const resolved: StoredAttention = { ...item, state: 'resolved', resolvedAt: at, resolution }
      tx.set(location, resolved)
      m.attentionCount = Math.max(0, m.attentionCount - 1)
      this.emit(tx, path, m, at, { type: 'attention.resolved', itemId: id, resolution })
      if (!m.attentionCount) delete m.attentionSweepAt
      if (!active(m) && m.state !== 'cancelled' && (!item.budgetScope || m.attentionCount === 0)) {
        m.restartCount = 0
        this.nextLaunch(m, at)
      }
      return { item: resolved, m }
    })
    await this.schedule(m)
    return item
  }

  dailyPath(uid: string, at: number) { return this.store.user(uid) + '/usageDays/' + new Date(at).toISOString().slice(0, 10) }

  async sweep() {
    await eachConcurrent(await this.store.sweepCandidates(this.now()), 4, async candidate => {
      const m = await this.change(candidate.userId, candidate.id, async (tx, m, path, at) => {
        if (active(m) && m.heartbeatAt <= at - stale) {
          if (m.eventSeq > m.progressSeq) m.restartCount = 0
          m.progressSeq = m.eventSeq
          m.deleteSeq ??= m.launchSeq
          if (m.restartCount >= 3) this.openAttention(tx, path, m, at, {
            id: m.id + '-restart-' + m.launchSeq, missionId: m.id, kind: 'blocker', title: 'La misión se ha interrumpido varias veces. ¿Quieres reintentar?',
            options: [{ id: 'retry', label: 'Reintentar', style: 'primary' }], state: 'open', createdAt: at,
          })
          else { m.restartCount++; this.nextLaunch(m, at) }
        }
        if (m.attentionSweepAt !== undefined && m.attentionSweepAt <= at) {
          const items = await tx.children<StoredAttention>(path + '/attention', 'state', 'open')
          delete m.attentionSweepAt
          for (const item of items) {
            const age = at - item.createdAt
            if (age >= 14 * day && item.reminder !== 14) {
              if (m.state === 'waiting_user') {
                m.state = 'paused'
                this.emit(tx, path, m, at, { type: 'mission.paused', reason: 'no_response' })
              }
              tx.set(path + '/attention/' + item.id, { ...item, reminder: 14 })
            } else if (age < 14 * day) {
              const due = age >= 3 * day ? 3 : age >= day ? 1 : undefined
              if (due && (item.reminder ?? 0) < due) {
                this.emit(tx, path, m, at, { type: 'attention.reminded', itemId: item.id, afterDays: due })
                tx.set(path + '/attention/' + item.id, { ...item, reminder: due })
              }
              const next = item.createdAt + (age >= 3 * day ? 14 : age >= day ? 3 : 1) * day
              m.attentionSweepAt = Math.min(m.attentionSweepAt ?? Infinity, next)
            }
          }
        }
        return m
      })
      await this.cleanup(m)
      await this.schedule(m)
    })
  }
}
