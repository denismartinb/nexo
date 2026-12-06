import { randomBytes, randomUUID } from 'node:crypto'
import { Firestore } from '@google-cloud/firestore'
import { GoogleAuth } from 'google-auth-library'
import { firestoreDatabaseId } from './firestore-database.ts'
import { firestoreCollectionName } from './firestore-collections.ts'
import { type Occurrence, type Rule, occurrenceKey, ruleInput, scheduledAt, verifySignature } from './automation-types.ts'
import { type EmailProvider } from './email.ts'
import { Problem } from './mission.ts'
import { evaluate, monitorUrl } from './monitor.ts'
import type { z } from 'zod'
import { asUser, assertVisible, currentUser, requireUserId, userQuery, visible } from './user-context.ts'

export type TriggerJob = { ruleId: string; revision: number; key: number | string }
type MissionCreator = { create(key: string, input: { goal: string }): Promise<{ id: string }> }
type Change<T> = { value: T; rule?: Rule | null; run?: Occurrence }
export interface AutomationStore {
  list(): Promise<Rule[]>
  upcoming(at: number): Promise<Rule[]>
  history(): Promise<Occurrence[]>
  pendingEmail(): Promise<Occurrence[]>
  read(id: string): Promise<Rule | undefined>
  change<T>(id: string, key: string, update: (rule?: Rule, run?: Occurrence) => Change<T>): Promise<T>
  watch?(uid: string, rules: (active: number) => void, run: (item: Occurrence) => void, error: () => void): () => void
}

export class MemoryAutomations implements AutomationStore {
  private rules = new Map<string, Rule>()
  private runs = new Map<string, Occurrence>()
  private listeners = new Set<(item?: Occurrence) => void>()
  constructor(scripted = false) {
    if (!scripted) return
    const now = Date.now()
    const rules: Rule[] = [
      { id: randomUUID(), userId: currentUser()?.uid ?? 'local-owner', title: 'Resumen de la mañana', revision: 1, createdAt: now, active: true, nextAt: now + 3_600_000,
        trigger: { kind: 'schedule', everyMinutes: 1440 }, action: { kind: 'mission', goal: 'Prepara un resumen diario de novedades.' } },
      { id: randomUUID(), userId: currentUser()?.uid ?? 'local-owner', title: 'Vigilar cambios importantes', revision: 1, createdAt: now - 60_000, active: true, nextAt: now + 900_000,
        trigger: { kind: 'monitor', everyMinutes: 15, url: 'https://example.com', format: 'html', path: '', expected: 'example' },
        action: { kind: 'notice', text: 'Se ha detectado un cambio en la página.' } },
      { id: randomUUID(), userId: currentUser()?.uid ?? 'local-owner', title: 'Aviso de despliegue', revision: 1, createdAt: now - 120_000, active: false, nextAt: null,
        trigger: { kind: 'webhook' }, action: { kind: 'mission', goal: 'Revisa el último despliegue.' } },
    ]
    for (const rule of rules) this.rules.set(rule.id, rule)
    const first = rules[0]!
    this.runs.set('seed-run', { id: 'seed-run', userId: first.userId, ruleId: first.id, title: first.title, kind: 'schedule', at: now - 300_000, state: 'fired' })
  }
  async list() { return structuredClone([...this.rules.values()].filter(visible).sort((a, b) => b.createdAt - a.createdAt)) }
  async upcoming(at: number) {
    return structuredClone([...this.rules.values()].filter(rule => rule.nextAt !== null && rule.nextAt <= at))
  }
  async history() { return structuredClone([...this.runs.values()].filter(visible).sort((a, b) => b.at - a.at).slice(0, 40)) }
  async pendingEmail() {
    return structuredClone([...this.runs.values()].filter(run => visible(run) && run.delivery?.state === 'pending').sort((a, b) => b.at - a.at).slice(0, 40))
  }
  async read(id: string) { return structuredClone(visible(this.rules.get(id))) }
  async change<T>(id: string, key: string, update: (rule?: Rule, run?: Occurrence) => Change<T>) {
    assertVisible(this.rules.get(id)); assertVisible(this.runs.get(key))
    const { value, rule, run } = update(structuredClone(this.rules.get(id)), structuredClone(this.runs.get(key)))
    assertVisible(rule ?? undefined); assertVisible(run)
    if (rule === null) this.rules.delete(id)
    else if (rule) this.rules.set(id, structuredClone(rule))
    if (run) this.runs.set(key, structuredClone(run))
    if (rule !== undefined || run) for (const listener of this.listeners) listener(run)
    return structuredClone(value)
  }
  watch(uid: string, rules: (active: number) => void, run: (item: Occurrence) => void) {
    const listener = (item?: Occurrence) => {
      rules([...this.rules.values()].filter(rule => rule.userId === uid && rule.active).length)
      if (item?.userId === uid && (item.state === 'fired' || item.state === 'failed')) run(item)
    }
    this.listeners.add(listener)
    queueMicrotask(() => { if (this.listeners.has(listener)) listener() })
    return () => { this.listeners.delete(listener) }
  }
}

export class FirestoreAutomations implements AutomationStore {
  private db
  private rules
  private runs
  constructor(projectId: string) {
    this.db = new Firestore({ projectId, databaseId: firestoreDatabaseId() })
    this.rules = this.db.collection(firestoreCollectionName('automations'))
    this.runs = this.db.collection(firestoreCollectionName('automationRuns'))
  }
  async list() { return (await userQuery(this.rules).orderBy('createdAt', 'desc').get()).docs.map(d => d.data() as Rule) }
  async upcoming(at: number) {
    return (await this.rules.where('nextAt', '>=', 0).where('nextAt', '<=', at).limit(20).get()).docs.map(d => d.data() as Rule)
  }
  async history() { return (await userQuery(this.runs).orderBy('at', 'desc').limit(40).get()).docs.map(d => d.data() as Occurrence) }
  async pendingEmail() {
    const runs = (await userQuery(this.runs).where('delivery.state', '==', 'pending').limit(200).get()).docs.map(d => d.data() as Occurrence)
    return runs.sort((a, b) => b.at - a.at).slice(0, 40)
  }
  async read(id: string) { return visible((await this.rules.doc(id).get()).data() as Rule | undefined) }
  watch(uid: string, rules: (active: number) => void, run: (item: Occurrence) => void, error: () => void) {
    const stopRules = this.rules.where('userId', '==', uid).onSnapshot(snapshot => {
      rules(snapshot.docs.filter(doc => doc.get('active') === true).length)
    }, error)
    let ready = false
    const stopRuns = this.runs.where('userId', '==', uid).orderBy('at', 'desc').limit(40).onSnapshot(snapshot => {
      if (ready) for (const change of snapshot.docChanges()) {
        if (change.type === 'removed') continue
        const item = change.doc.data() as Occurrence
        if (item.state === 'fired' || item.state === 'failed') run(item)
      }
      ready = true
    }, error)
    return () => { stopRules(); stopRuns() }
  }
  change<T>(id: string, key: string, update: (rule?: Rule, run?: Occurrence) => Change<T>) {
    return this.db.runTransaction(async tx => {
      const doc = this.rules.doc(id)
      const event = this.runs.doc(key)
      const [rule, run] = await tx.getAll(doc, event)
      assertVisible(rule.data() as Rule | undefined); assertVisible(run.data() as Occurrence | undefined)
      const result = update(rule.data() as Rule | undefined, run.data() as Occurrence | undefined)
      assertVisible(result.rule ?? undefined); assertVisible(result.run)
      if (result.rule === null) tx.delete(doc)
      else if (result.rule) tx.set(doc, result.rule)
      if (result.run) tx.set(event, result.run)
      return result.value
    })
  }
}

export class GoogleTriggers {
  private auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' })
  async enqueue(job: TriggerJob) {
    const queue = process.env.NEXO_TASK_QUEUE
    const service = process.env.NEXO_SERVICE_URL
    const identity = process.env.NEXO_TASK_INVOKER
    if (!queue || !service || !identity) throw new Error('Cloud Tasks no configurado')
    const client = await this.auth.getClient()
    try {
      await client.request({ method: 'POST', url: 'https://cloudtasks.googleapis.com/v2/' + queue + '/tasks', data: { task: {
        name: queue + '/tasks/' + occurrenceKey(job.ruleId, job.revision, job.key),
        dispatchDeadline: '30s',
        httpRequest: {
          url: service + '/internal/automation/task', httpMethod: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: Buffer.from(JSON.stringify(job)).toString('base64'),
          oidcToken: { serviceAccountEmail: identity, audience: service },
        },
      } } })
    } catch (error) {
      if (!(error instanceof Error && 'status' in error && error.status === 409)) throw error
    }
  }
  async publish(job: TriggerJob) {
    const topic = process.env.NEXO_WEBHOOK_TOPIC
    if (!topic) throw new Error('Pub/Sub no configurado')
    const client = await this.auth.getClient()
    await client.request({ method: 'POST', url: 'https://pubsub.googleapis.com/v1/' + topic + ':publish',
      data: { messages: [{ data: Buffer.from(JSON.stringify(job)).toString('base64') }] } })
  }
}

export class Automations {
  private store: AutomationStore
  private engine: MissionCreator
  private triggers: Pick<GoogleTriggers, 'enqueue' | 'publish'>
  private email: EmailProvider
  private monitor: typeof evaluate
  private now: typeof Date.now
  constructor(
    store: AutomationStore, engine: MissionCreator, triggers: Pick<GoogleTriggers, 'enqueue' | 'publish'>,
    email: EmailProvider, monitor = evaluate, now = Date.now,
  ) {
    this.store = store
    this.engine = engine
    this.triggers = triggers
    this.email = email
    this.monitor = monitor
    this.now = now
  }
  list() { return this.store.list() }
  watch(uid: string, rules: (active: number) => void, run: (item: Occurrence) => void, error: () => void) {
    return this.store.watch?.(uid, rules, run, error)
  }
  history() { return this.store.history() }
  pendingEmail() { return this.store.pendingEmail() }
  async save(input: z.infer<typeof ruleInput>, id: string = randomUUID(), replace = false) {
    if (input.trigger.kind === 'monitor') {
      try { monitorUrl(input.trigger.url) } catch { throw new Problem(400, 'Usa una URL HTTPS pública sin credenciales ni puerto.') }
    }
    const result = await this.store.change(id, id, current => {
      if (replace && !current) throw new Problem(404, 'Automatización inexistente.')
      const now = this.now()
      const rule: Rule = { ...input, id, userId: current?.userId ?? requireUserId(), revision: (current?.revision ?? 0) + 1, createdAt: current?.createdAt ?? now,
        active: current?.active ?? true, nextAt: null }
      if (input.trigger.kind === 'webhook') rule.signingKey = current?.signingKey ?? randomBytes(32).toString('hex')
      rule.nextAt = scheduledAt(rule, now)
      return { value: { rule, newKey: current?.signingKey ? undefined : rule.signingKey }, rule }
    })
    return result
  }
  async enable(id: string, active: boolean) {
    return this.store.change(id, id, current => {
      if (!current) throw new Problem(404, 'Automatización inexistente.')
      if (current.active === active) return { value: current }
      const rule: Rule = { ...current, active, revision: current.revision + 1, nextAt: null, matched: false }
      rule.nextAt = scheduledAt(rule, this.now())
      return { value: rule, rule }
    })
  }
  async remove(id: string) {
    return this.store.change(id, id, current => {
      if (!current) throw new Problem(404, 'Automatización inexistente.')
      return { value: undefined, rule: null }
    })
  }
  async sweep() {
    const due = await this.store.upcoming(this.now())
    const results = await Promise.allSettled(due.filter(rule => rule.userId && rule.nextAt !== null)
      .map(rule => this.triggers.enqueue({ ruleId: rule.id, revision: rule.revision, key: rule.nextAt! })))
    const errors = results.filter(result => result.status === 'rejected')
    if (errors.length) throw errors[0].reason
  }
  async webhook(id: string, timestamp: string, event: string, body: Buffer, signature: string) {
    const rule = await this.store.read(id)
    if (!rule?.active || rule.trigger.kind !== 'webhook' || !rule.signingKey ||
        !verifySignature(rule.signingKey, timestamp, event, body, signature, this.now())) throw new Problem(401, 'Webhook no autorizado.')
    await this.triggers.publish({ ruleId: id, revision: rule.revision, key: event })
  }
  async process(job: TriggerJob) {
    const id = occurrenceKey(job.ruleId, job.revision, job.key)
    const eligible = (rule?: Rule) => rule?.active && rule.revision === job.revision &&
      (typeof job.key === 'string' ? rule.trigger.kind === 'webhook' : rule.nextAt === job.key && job.key <= this.now())
    const rule = await this.store.read(job.ruleId)
    if (!rule?.active || !rule.userId || rule.revision !== job.revision) return
    let matched = false
    let failed = false
    if (rule.trigger.kind === 'monitor' && eligible(rule)) {
      try { matched = await this.monitor(rule.trigger) } catch { failed = true }
    }
    const pending = await this.store.change(rule.id, id, (current, run) => {
      if (run) return { value: run.state === 'dispatching' && current?.revision === job.revision && current.active }
      if (!current || !eligible(current)) return { value: false }
      const now = this.now()
      const updated = { ...current, nextAt: scheduledAt(current, now) }
      if (current.trigger.kind === 'monitor' && !failed) updated.matched = matched
      const shouldFire = !failed && (current.trigger.kind !== 'monitor' || (matched && !current.matched))
      return { value: shouldFire, rule: updated, run: {
        id, userId: current.userId, ruleId: current.id, title: current.title, kind: current.trigger.kind, at: now,
        state: failed ? 'failed' : shouldFire ? 'dispatching' : 'ignored',
      } }
    })
    if (!pending) return
    const goal = rule.action.kind === 'mission' ? rule.action.goal : undefined
    const mission = goal ? await asUser({ uid: rule.userId, email: '' }, () => this.engine.create('automation:' + id, { goal })) : undefined
    await this.store.change(rule.id, id, (_current, run) => {
      if (run?.state !== 'dispatching') return { value: undefined }
      return { value: undefined, run: { ...run, state: 'fired',
        ...(mission ? { missionId: mission.id } : {}),
        ...(rule.action.kind === 'notice' ? { notice: rule.action.text,
          ...(rule.action.email ? { delivery: { to: rule.action.email, state: 'pending' as const } } : {}) } : {}),
      } }
    })
  }
  async resolveEmail(id: string, choice: 'approve' | 'reject') {
    const pending = await this.store.change(id, id, (_rule, run) => {
      if (!run?.delivery || !run.notice) throw new Problem(404, 'Aviso de correo inexistente.')
      if (run.delivery.state !== 'pending') throw new Problem(409, 'La decisión de correo ya se resolvió.')
      const updated: Occurrence = { ...run, delivery: { ...run.delivery, state: choice === 'approve' ? 'sending' : 'rejected' } }
      return { value: updated, run: updated }
    })
    if (choice === 'reject') return pending
    let state: 'sent' | 'dry-run' | 'uncertain'
    try { state = await this.email.send({ to: pending.delivery!.to, subject: pending.title, body: pending.notice! }) }
    catch { state = 'uncertain' }
    return this.store.change(id, id, (_rule, run) => {
      const updated = { ...run!, delivery: { ...run!.delivery!, state } }
      return { value: updated, run: updated }
    })
  }
}
