import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { Firestore } from '@google-cloud/firestore'
import { GoogleAuth } from 'google-auth-library'
import { firestoreDatabaseId } from './firestore-database.ts'
import { firestoreCollectionName } from './firestore-collections.ts'
import { type Occurrence, type Rule, type WatchMetric, asRoutine, eventId, occurrenceKey, ruleInput, scheduledAt, spreadFor, verifySignature } from './automation-types.ts'
import type { RoutineDisplayResult } from '@nexo/contracts'
import { type EmailProvider } from './email.ts'
import { type Engine } from './engine.ts'
import { Problem } from './mission.ts'
import { evaluate, monitorUrl, safeFetch } from './monitor.ts'
import { type RoutineInput } from './routine-schedule.ts'
import type { z } from 'zod'
import { betaPlan, enforceCount, metered, plans, quotaKey } from './plans.ts'
import { asUser, assertVisible, currentUser, requireUserId, userQuery, visible } from './user-context.ts'

export type TriggerJob = { ruleId: string; revision: number; key: number | string; context?: string; manual?: true }
type Change<T> = { value: T; rule?: Rule | null; run?: Occurrence; count?: boolean }
type Limit = { uid: string; active?: true; day?: number }
type ChangeRule<T> = (rule?: Rule, run?: Occurrence, limit?: number) => Change<T>
type MissionDispatch = { create(key: string, input: Parameters<Engine['create']>[1]): Promise<{ id: string }> }
type RoutineOptions = {
  signingMaster?: string
  watch: (rule: RoutineInput, previous: string, current: string) => Promise<{ notice: string; metric?: WatchMetric; display?: RoutineDisplayResult } | undefined>
  readMission: (id: string) => Promise<{ state: string; result?: string } | undefined>
  fetchWatch?: (url: string) => Promise<string>
  /** P18 · ¿Reparte esta persona sus rutinas de la misma hora? (`routine.unattended` encendida). */
  spread?: (uid: string) => Promise<boolean>
}
const routineQuota = 'Has alcanzado el límite de rutinas de tu plan.'
export interface AutomationStore {
  list(): Promise<Rule[]>
  upcoming(at: number): Promise<Rule[]>
  history(): Promise<Occurrence[]>
  reminderCandidates(ruleId: string): AsyncIterable<Occurrence>
  pendingEmail(): Promise<Occurrence[]>
  read(id: string): Promise<Rule | undefined>
  watch?(uid: string, rules: (active: number) => void, run: (item: Occurrence) => void, error: () => void): () => void
  change<T>(id: string, key: string, update: ChangeRule<T>, limit?: Limit): Promise<T>
}

export class MemoryAutomations implements AutomationStore {
  private rules = new Map<string, Rule>()
  private runs = new Map<string, Occurrence>()
  private listeners = new Set<(run?: Occurrence) => void>()
  exportUser(uid: string) {
    return { routines: [...this.rules.values()].filter(item => item.userId === uid).map(item => structuredClone(item)),
      occurrences: [...this.runs.values()].filter(item => item.userId === uid).map(item => structuredClone(item)) }
  }
  eraseUser(uid: string) {
    for (const [id, item] of this.rules) if (item.userId === uid) this.rules.delete(id)
    for (const [id, item] of this.runs) if (item.userId === uid) this.runs.delete(id)
  }
  private counts = new Map<string, { day: number; runs: number }>()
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
  async *reminderCandidates(ruleId: string) {
    yield* structuredClone([...this.runs.values()].filter(run => visible(run) && run.ruleId === ruleId && run.state === 'fired')
      .sort((a, b) => b.at - a.at || b.id.localeCompare(a.id)))
  }
  async pendingEmail() {
    return structuredClone([...this.runs.values()].filter(run => visible(run) && run.delivery?.state === 'pending').sort((a, b) => b.at - a.at).slice(0, 40))
  }
  async read(id: string) { return structuredClone(visible(this.rules.get(id))) }
  async change<T>(id: string, key: string, update: ChangeRule<T>, limit?: Limit) {
    assertVisible(this.rules.get(id)); assertVisible(this.runs.get(key))
    const previous = limit && this.counts.get(limit.uid)
    const total = limit?.active
      ? [...this.rules.values()].filter(rule => rule.userId === limit.uid && rule.active).length
      : previous && previous.day === limit?.day ? previous.runs : 0
    const { value, rule, run, count } = update(structuredClone(this.rules.get(id)), structuredClone(this.runs.get(key)), total)
    assertVisible(rule ?? undefined); assertVisible(run)
    if (rule && !this.rules.has(id) && metered(rule.userId))
      enforceCount([...this.rules.values()].filter(item => item.userId === rule.userId).length, plans[betaPlan].routines, routineQuota)
    if (rule === null) this.rules.delete(id)
    else if (rule) this.rules.set(id, structuredClone(rule))
    if (run) this.runs.set(key, structuredClone(run))
    if (count && limit?.day !== undefined) this.counts.set(limit.uid, { day: limit.day, runs: total + 1 })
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
  watch(uid: string, rules: (active: number) => void, run: (item: Occurrence) => void, error: () => void) {
    const stopRules = this.rules.where('userId', '==', uid).onSnapshot(snapshot => {
      rules(snapshot.docs.filter(doc => doc.get('active') === true).length)
    }, error)
    let ready = false
    // Prueba en dev19 (9-dic): cada cambio de una ejecución (entrega, email…) volvía a avisar y la web pedía la agenda en
    // ráfaga. Se avisa una vez por ejecución y estado, y solo de las recientes.
    const told = new Set<string>()
    const stopRuns = this.runs.where('userId', '==', uid).orderBy('at', 'desc').limit(40).onSnapshot(snapshot => {
      for (const change of snapshot.docChanges()) {
        if (change.type === 'removed') continue
        const item = change.doc.data() as Occurrence
        if (item.state !== 'fired' && item.state !== 'failed') continue
        const key = change.doc.id + ':' + item.state + ':' + (item.notice ? 1 : 0)
        if (told.has(key)) continue
        told.add(key)
        if (ready && item.at >= Date.now() - 10 * 60_000) run(item)
      }
      ready = true
    }, error)
    return () => { stopRules(); stopRuns() }
  }
  constructor(projectId: string) {
    this.db = new Firestore({ projectId, databaseId: firestoreDatabaseId() })
    this.rules = this.db.collection(firestoreCollectionName('automations'))
    this.runs = this.db.collection(firestoreCollectionName('automationRuns'))
  }
  async list() { return (await userQuery(this.rules).orderBy('createdAt', 'desc').get()).docs.map(d => d.data() as Rule) }
  async upcoming(at: number) {
    return (await this.rules.where('nextAt', '>=', 0).where('nextAt', '<=', at).get()).docs.map(d => d.data() as Rule)
  }
  async history() { return (await userQuery(this.runs).orderBy('at', 'desc').limit(40).get()).docs.map(d => d.data() as Occurrence) }
  async *reminderCandidates(ruleId: string) {
    let query = userQuery(this.runs).where('ruleId', '==', ruleId).where('state', '==', 'fired').orderBy('at', 'desc').limit(20)
    while (true) {
      const page = await query.get()
      for (const doc of page.docs) yield doc.data() as Occurrence
      if (page.size < 20) return
      query = query.startAfter(page.docs.at(-1)!)
    }
  }
  async pendingEmail() {
    const runs = (await userQuery(this.runs).where('delivery.state', '==', 'pending').limit(200).get()).docs.map(d => d.data() as Occurrence)
    return runs.sort((a, b) => b.at - a.at).slice(0, 40)
  }
  async read(id: string) { return visible((await this.rules.doc(id).get()).data() as Rule | undefined) }
  change<T>(id: string, key: string, update: ChangeRule<T>, limit?: Limit) {
    return this.db.runTransaction(async tx => {
      const doc = this.rules.doc(id)
      const event = this.runs.doc(key)
      const [rule, run] = await tx.getAll(doc, event)
      assertVisible(rule.data() as Rule | undefined); assertVisible(run.data() as Occurrence | undefined)
      const counter = limit && this.rules.doc('_limits').collection('users').doc(occurrenceKey(limit.uid, 0, 'limits'))
      const counts = counter ? (await tx.get(counter)).data() : undefined
      const total = limit?.active
        ? (await tx.get(this.rules.where('userId', '==', limit.uid))).docs.filter(doc => doc.data().active).length
        : counts && counts.day === limit?.day ? Number(counts.runs) : 0
      const result = update(rule.data() as Rule | undefined, run.data() as Occurrence | undefined, total)
      assertVisible(result.rule ?? undefined); assertVisible(result.run)
      const uid = result.rule?.userId ?? result.run?.userId
      if (uid && metered(uid) && (await tx.get(this.db.collection(firestoreCollectionName('accountQuotas')).doc('deleted-' + quotaKey(uid)))).exists)
        throw new Problem(403, 'Esta cuenta se está eliminando.')
      if (result.rule && !rule.exists && metered(result.rule.userId)) {
        const gate = this.db.collection(firestoreCollectionName('accountQuotas')).doc('routines-' + quotaKey(result.rule.userId))
        await tx.get(gate)
        const routines = await tx.get(this.rules.where('userId', '==', result.rule.userId).limit(plans[betaPlan].routines))
        enforceCount(routines.size, plans[betaPlan].routines, routineQuota)
        tx.set(gate, { userId: result.rule.userId })
      }
      if (result.rule === null) tx.delete(doc)
      else if (result.rule) tx.set(doc, result.rule)
      if (result.run) tx.set(event, result.run)
      if (counter && result.rule && limit?.active) tx.set(counter, { activeChecked: true }, { merge: true })
      if (counter && result.count && limit?.day !== undefined) tx.set(counter, { day: limit.day, runs: total + 1 }, { merge: true })
      return result.value
    })
  }
}

export class GoogleTriggers {
  private auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' })
  private env: NodeJS.ProcessEnv
  constructor(env: NodeJS.ProcessEnv = process.env) { this.env = env }
  async enqueue(job: TriggerJob, repair?: number) {
    const queue = this.env.NEXO_TASK_QUEUE
    const service = this.env.NEXO_SERVICE_URL
    const identity = this.env.NEXO_TASK_INVOKER
    if (!queue || !service || !identity) throw new Error('Cloud Tasks no configurado')
    const client = await this.auth.getClient()
    try {
      await client.request({ method: 'POST', url: 'https://cloudtasks.googleapis.com/v2/' + queue + '/tasks', data: { task: {
        name: queue + '/tasks/' + occurrenceKey(job.ruleId, job.revision, job.key) + (repair === undefined ? '' : '-' + repair),
        ...(typeof job.key === 'number' ? { scheduleTime: new Date(Math.max(Date.now(), job.key)).toISOString() } : {}),
        dispatchDeadline: '120s',
        httpRequest: {
          url: service + '/internal/routines/fire', httpMethod: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: Buffer.from(JSON.stringify(job)).toString('base64'),
          oidcToken: { serviceAccountEmail: identity, audience: this.env.NEXO_CALLBACKS_OIDC_AUDIENCE || service },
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
  private engine: MissionDispatch
  private triggers: Pick<GoogleTriggers, 'enqueue' | 'publish'>
  private email: EmailProvider
  private monitor: (trigger: Parameters<typeof evaluate>[0]) => Promise<Awaited<ReturnType<typeof evaluate>> | boolean>
  private now: typeof Date.now
  private routines?: RoutineOptions
  constructor(
    store: AutomationStore, engine: MissionDispatch, triggers: Pick<GoogleTriggers, 'enqueue' | 'publish'>,
    email: EmailProvider, monitor: Automations['monitor'] = evaluate, now = Date.now,
    routines?: RoutineOptions,
  ) {
    this.store = store
    this.engine = engine
    this.triggers = triggers
    this.email = email
    this.monitor = monitor
    this.now = now
    this.routines = routines
  }
  list() { return this.store.list() }
  watch(uid: string, rules: (active: number) => void, run: (item: Occurrence) => void, error: () => void) {
    return this.store.watch?.(uid, rules, run, error)
  }
  history() { return this.store.history() }
  async reminders(rules: Rule[]) {
    let remindersUpdating = false
    let fallback: Promise<Occurrence[]> | undefined
    const store = this.store
    async function *candidates(ruleId: string) {
      try { yield* store.reminderCandidates(ruleId) }
      catch (error) {
        const failure = error as { code?: number | string; message?: string }
        if (![9, 'failed-precondition'].includes(failure.code ?? '') || !/index/i.test(failure.message ?? '')) throw error
        remindersUpdating = true
        fallback ??= store.history()
        yield* (await fallback).filter(run => run.ruleId === ruleId && run.state === 'fired').sort((a, b) => b.at - a.at)
      }
    }
    const periodic = rules.filter(rule => ['schedule', 'interval', 'cron'].includes(rule.trigger.kind))
    const reminders = await Promise.all(periodic.map(async rule => {
      for await (const run of candidates(rule.id)) {
        if (run.notice) return { ...run, preview: run.notice }
        if (!run.missionId) continue
        const mission = await this.routines?.readMission(run.missionId)
        if (mission?.state === 'completed') return { ...run, preview: (mission.result ?? 'Tu recordatorio está listo.').slice(0, 600) }
      }
    }))
    return { reminders: reminders.filter(item => item !== undefined).sort((a, b) => b.at - a.at || b.id.localeCompare(a.id)), remindersUpdating }
  }
  pendingEmail() { return this.store.pendingEmail() }
  read(id: string) { return this.store.read(id) }
  private signingKey(rule: Rule) {
    return rule.signingKey ?? (this.routines?.signingMaster
      ? createHmac('sha256', this.routines.signingMaster).update(JSON.stringify([rule.id, rule.userId])).digest('hex')
      : undefined)
  }
  webhookKey(rule: Rule) { return rule.trigger.kind === 'webhook' ? this.signingKey(rule) : undefined }

  private async schedule(rule: Rule) {
    if (!this.routines || rule.nextAt === null || rule.nextAt - this.now() > 24 * 86_400_000) return
    try { await this.triggers.enqueue({ ruleId: rule.id, revision: rule.revision, key: rule.nextAt }) }
    catch { console.warn(JSON.stringify({ event: 'routine.enqueue_failed' })) }
  }

  async saveRoutine(input: RoutineInput, id: string = randomUUID(), mode: 'create' | 'replace' | 'idempotent' = 'create') {
    if (input.trigger.kind === 'watch') {
      try { monitorUrl(input.trigger.url) } catch { throw new Problem(400, 'Usa una URL HTTPS pública sin credenciales ni puerto.') }
    }
    if (input.trigger.kind === 'webhook' && !this.routines?.signingMaster) throw new Problem(503, 'Webhooks no configurados.')
    const uid = requireUserId()
    const spread = await this.routines?.spread?.(uid).catch(() => false)
    const rule = await this.store.change<Rule>(id, id, (current, _run, active = 0) => {
      if (current && mode === 'idempotent') return { value: current }
      if (!current && mode === 'replace') throw new Problem(404, 'Rutina inexistente.')
      if (!current && active >= 20) throw new Problem(409, 'Se permiten hasta 20 rutinas activas.')
      const now = this.now()
      const notificationEmail = currentUser()?.email || current?.notificationEmail
      const rule: Rule = { ...input, id, userId: uid, revision: (current?.revision ?? 0) + 1, createdAt: current?.createdAt ?? now,
        active: current?.active ?? true, nextAt: null, action: current?.action.kind === 'notice'
          ? { ...current.action, text: input.instruction } : { kind: 'mission', goal: input.instruction },
        ...(notificationEmail ? { notificationEmail } : {}),
        // P18: lo concedido al crear se conserva si una edición no lo trae; un disparo por Gmail o Calendar concede leer su fuente.
        grants: routineGrantsFor(input, current),
        ...(spread && input.trigger.kind === 'cron' ? { spreadMs: spreadFor(id) } : {}),
        ...(current?.running ? { running: current.running } : {}),
        ...(current?.lastRunAt !== undefined ? { lastRunAt: current.lastRunAt } : {}),
        ...(input.display === undefined && current && 'instruction' in current && current.display ? { display: current.display } : {}),
        ...(input.trigger.kind === 'webhook' && current?.signingKey ? { signingKey: current.signingKey } : {}) }
      // P20: la web del navegador solo con el permiso `browser` (nunca un campo indefinido: Firestore lo rechaza).
      const web = routineBrowserFor(input, current)
      if (web) Object.assign(rule, { browserUrl: web }); else delete (rule as { browserUrl?: string }).browserUrl
      rule.nextAt = scheduledAt(rule, now)
      return { value: rule, rule }
    }, { uid, active: true })
    await this.schedule(rule)
    return rule
  }
  async save(input: z.infer<typeof ruleInput>, id: string = randomUUID(), replace = false) {
    if (input.trigger.kind === 'monitor') {
      try { monitorUrl(input.trigger.url) } catch { throw new Problem(400, 'Usa una URL HTTPS pública sin credenciales ni puerto.') }
    }
    const result = await this.store.change(id, id, (current, _run, total = 0) => {
      if (replace && !current) throw new Problem(404, 'Automatización inexistente.')
      if (!current && total >= 20) throw new Problem(409, 'Se permiten hasta 20 rutinas activas.')
      const now = this.now()
      const rule: Rule = { ...input, id, userId: current?.userId ?? requireUserId(), revision: (current?.revision ?? 0) + 1, createdAt: current?.createdAt ?? now,
        active: current?.active ?? true, nextAt: null, ...(current?.running ? { running: current.running } : {}) }
      if (input.trigger.kind === 'webhook' && !this.routines) rule.signingKey = current?.signingKey ?? randomBytes(32).toString('hex')
      if (input.trigger.kind === 'webhook' && !this.signingKey(rule) && !current?.signingKey) throw new Problem(503, 'Webhooks no configurados.')
      if (input.trigger.kind === 'webhook' && current?.signingKey) rule.signingKey = current.signingKey
      rule.nextAt = scheduledAt(rule, now)
      return { value: { rule, newKey: input.trigger.kind === 'webhook' && current?.trigger.kind !== 'webhook' ? this.signingKey(rule) : undefined }, rule }
    }, { uid: requireUserId(), active: true })
    await this.schedule(result.rule)
    return result
  }
  async enable(id: string, active: boolean, reason?: string) {
    const rule = await this.store.change<Rule>(id, id, (current, _run, total = 0) => {
      if (!current) throw new Problem(404, 'Automatización inexistente.')
      if (current.active === active) return { value: current }
      if (active && total >= 20) throw new Problem(409, 'Se permiten hasta 20 rutinas activas.')
      const { pausedReason: _reason, ...rest } = current
      const rule: Rule = { ...rest, active, revision: current.revision + 1, nextAt: null, matched: false, ...(!active && reason ? { pausedReason: reason.slice(0, 200) } : {}) }
      rule.nextAt = scheduledAt(rule, this.now())
      return { value: rule, rule }
    }, active ? { uid: requireUserId(), active: true } : undefined)
    await this.schedule(rule)
    return rule
  }
  async remove(id: string) {
    return this.store.change(id, id, current => {
      if (!current) throw new Problem(404, 'Automatización inexistente.')
      return { value: undefined, rule: null }
    })
  }
  async sweep() {
    const now = this.now()
    const due = await this.store.upcoming(now + (this.routines ? 900_000 : 0))
    const results = await Promise.allSettled(due.filter(rule => rule.userId && rule.nextAt !== null)
      .map(rule => this.triggers.enqueue({ ruleId: rule.id, revision: rule.revision, key: rule.nextAt! },
        this.routines && rule.nextAt! <= now ? Math.floor(now / 900_000) : undefined)))
    const errors = results.filter(result => result.status === 'rejected')
    if (errors.length) throw errors[0].reason
  }
  async webhook(id: string, timestamp: string, event: string, body: Buffer, signature: string) {
    const rule = await this.store.read(id)
    const key = rule && this.signingKey(rule)
    if (!rule?.active || rule.trigger.kind !== 'webhook' || !key ||
        !verifySignature(key, timestamp, event, body, signature, this.now())) throw new Problem(401, 'Webhook no autorizado.')
    const context = body.toString('utf8')
    try { JSON.parse(context) } catch { throw new Problem(400, 'Cuerpo JSON no válido.') }
    const job = { ruleId: id, revision: rule.revision, key: event, context }
    if (this.routines) await this.triggers.enqueue(job)
    else await this.triggers.publish(job)
  }
  async runNow(id: string) {
    const rule = await this.store.read(id)
    if (!rule) throw new Problem(404, 'Rutina inexistente.')
    if (!rule.active) throw new Problem(409, 'La rutina está en pausa.')
    await this.triggers.enqueue({ ruleId: id, revision: rule.revision, key: randomUUID(), manual: true })
  }

  async connectorEvent(input: { userId: string; ruleId: string; source: 'gmail' | 'calendar'; eventId: string; data: unknown }) {
    return asUser({ uid: input.userId, email: '' }, async () => {
      const rule = await this.store.read(input.ruleId)
      if (!rule?.active || rule.trigger.kind !== 'event' || rule.trigger.source !== input.source) return false
      const key = eventId.parse(input.eventId)
      const context = JSON.stringify(input.data)
      if (!context || Buffer.byteLength(context) > 16_384) throw new Problem(413, 'Evento demasiado grande.')
      await this.triggers.enqueue({ ruleId: rule.id, revision: rule.revision, key, context })
      return true
    })
  }

  private async processRoutine(rule: Rule & RoutineInput, job: TriggerJob, id: string) {
    const now = this.now()
    const prior = rule.running
    // P19/P20 en dev19: en callbacks no hay sesión; sin `asUser`, la segunda ejecución de cada rutina daba 401 y Cloud Tasks reintentaba.
    const previousMission = prior?.missionId ? await asUser({ uid: rule.userId, email: '' }, () => this.routines?.readMission(prior.missionId!)) : undefined
    const previousRunning = previousMission !== undefined && !['completed', 'failed', 'cancelled'].includes(previousMission.state)
    const eligible = (current: Rule) => current.active && current.revision === job.revision && (job.manual ||
      (typeof job.key === 'number' ? current.nextAt === job.key && job.key <= now :
        (current.trigger.kind === 'webhook' || current.trigger.kind === 'event') && job.context !== undefined))
    const claimed = await this.store.change<Rule | undefined>(rule.id, id, (current, run, runs = 0) => {
      if (!current || !current.active || current.revision !== job.revision) return { value: undefined }
      if (run && !(run.state === 'dispatching' && current.running?.id === id && current.running.until <= now)) return { value: undefined }
      if (!run && !eligible(current)) return { value: undefined }
      const lock = current.running
      const overlap = lock && (!run || lock.id !== id) && (lock.missionId
        ? prior?.missionId !== lock.missionId || previousRunning : lock.until > now)
      const reason = overlap ? 'overlap' : !run && runs >= 200 ? 'daily-limit' : undefined
      const next = { ...current, nextAt: !run && typeof job.key === 'number' ? scheduledAt(current, now) : current.nextAt }
      if (!reason) {
        next.running = { id, until: now + 120_000 }
        next.lastRunAt = run?.at ?? now
      }
      return { value: next, rule: next, count: !run && !reason, run: {
        id, userId: current.userId, ruleId: current.id, title: current.title, kind: rule.trigger.kind, at: run?.at ?? now,
        state: reason ? 'ignored' : 'dispatching', ...(reason ? { reason } : {}),
      } }
    }, { uid: rule.userId, day: Math.floor(now / 86_400_000) })
    if (!claimed) return
    await this.schedule(claimed)
    if (claimed.running?.id !== id || claimed.running.until !== now + 120_000) return
    let missionId: string | undefined
    let notice: string | undefined
    let snapshot: string | undefined
    let metric: WatchMetric | undefined
    let display: RoutineDisplayResult | undefined
    let state: Occurrence['state'] = 'fired'
    try {
      if (rule.trigger.kind === 'watch' && this.routines) {
        snapshot = (await (this.routines.fetchWatch ?? safeFetch)(rule.trigger.url)).slice(0, 24_000)
        if (rule.snapshot !== undefined && snapshot !== rule.snapshot) {
          const result = await this.routines.watch(rule, rule.snapshot, snapshot)
          notice = result?.notice
          metric = result?.metric
          display = result?.display
        }
        if (!notice) state = 'ignored'
      } else if (rule.action.kind === 'notice') {
        notice = rule.action.text
      } else {
        const mission = await asUser({ uid: rule.userId, email: '' }, () => this.engine.create('automation:' + id, {
          goal: rule.instruction, routineId: rule.id, routineRun: true, notificationEmail: rule.notificationEmail,
          ...(job.context === undefined ? {} : { routineContext: job.context }),
        }))
        missionId = mission.id
      }
      if (notice && rule.trigger.kind === 'watch') {
        const mission = await asUser({ uid: rule.userId, email: '' }, () => this.engine.create('automation:' + id, {
          goal: rule.instruction, routineId: rule.id, routineRun: true, routineNotice: notice, notificationEmail: rule.notificationEmail,
        }))
        missionId = mission.id
      }
    } catch {
      state = 'failed'
      snapshot = undefined
    }
    await this.store.change(rule.id, id, (current, run) => {
      if (run?.state !== 'dispatching' || current?.running?.id !== id || current.running.until !== claimed.running?.until) return { value: undefined }
      const updated = { ...current }
      if (missionId && !notice) updated.running = { ...current.running, missionId }
      else delete updated.running
      if (snapshot !== undefined && current.revision === rule.revision) updated.snapshot = snapshot
      const currentWatchNotice = notice && state === 'fired' && rule.trigger.kind === 'watch' && current.revision === rule.revision ? notice : undefined
      if (currentWatchNotice) {
        updated.lastNotice = currentWatchNotice
        if (display) updated.lastDisplay = display
        else delete updated.lastDisplay
      }
      const newResult = currentWatchNotice && currentWatchNotice !== current.lastNotice
      const email = notice && rule.action.kind === 'notice' ? rule.action.email : undefined
      return { value: undefined, rule: updated, run: { ...run, state, ...(missionId ? { missionId } : {}), ...(notice ? { notice } : {}),
        ...(newResult ? { newResult: true as const, ...(metric ? { metric } : {}) } : {}),
        ...(email ? { delivery: { to: email, state: 'pending' } } : {}) } }
    })
  }

  async process(job: TriggerJob) {
    const id = occurrenceKey(job.ruleId, job.revision, job.manual ? 'manual:' + job.key : job.key)
    const eligible = (rule?: Rule) => rule?.active && rule.revision === job.revision &&
      (typeof job.key === 'string' ? rule.trigger.kind === 'webhook' : rule.nextAt === job.key && job.key <= this.now())
    const rule = await this.store.read(job.ruleId)
    if (!rule?.active || !rule.userId || rule.revision !== job.revision) return
    if (this.routines || 'instruction' in rule) return this.processRoutine(asRoutine(rule), job, id)
    let matched = false
    let failed = false
    let value: NonNullable<Rule['observations']>[number]['value'] | undefined
    if (rule.trigger.kind === 'monitor' && eligible(rule)) {
      try {
        const observed = await this.monitor(rule.trigger)
        matched = typeof observed === 'boolean' ? observed : observed.matched
        value = typeof observed === 'boolean' ? observed : observed.value
      } catch { failed = true }
    }
    const pending = await this.store.change(rule.id, id, (current, run) => {
      if (run) return { value: run.state === 'dispatching' && current?.revision === job.revision && current.active }
      if (!current || !eligible(current)) return { value: false }
      const now = this.now()
      const updated = { ...current, nextAt: scheduledAt(current, now) }
      if (current.trigger.kind === 'monitor' && !failed) {
        updated.matched = matched
        if (value !== undefined) updated.observations = [...(current.observations ?? []), { at: now, value }].slice(-12)
      }
      const shouldFire = !failed && (current.trigger.kind !== 'monitor' || (matched && !current.matched))
      return { value: shouldFire, rule: updated, run: {
        id, userId: current.userId, ruleId: current.id, title: current.title, kind: current.trigger.kind, at: now,
        state: failed ? 'failed' : shouldFire ? 'dispatching' : 'ignored',
      } }
    })
    if (!pending) return
    const goal = rule.action.kind === 'mission' ? rule.action.goal : undefined
    const latestRule = await this.store.read(rule.id)
    if (latestRule?.revision === rule.revision) await this.schedule(latestRule)
    const mission = goal ? await asUser({ uid: rule.userId, email: '' }, () => this.engine.create('automation:' + id, { goal, routineId: rule.id, routineRun: true,
      ...(job.context === undefined ? {} : { routineContext: job.context }) })) : undefined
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

/** P20: la web del navegador se conserva si una edición no trae ni permisos ni web; sin el permiso `browser`, se quita. */
export function routineBrowserFor(input: RoutineInput, current?: Rule): string | undefined {
  if (!routineGrantsFor(input, current).includes('browser')) return undefined
  const url = input.browserUrl ?? (current && 'browserUrl' in current ? current.browserUrl as string | undefined : undefined)
  if (!url) throw new Problem(400, 'Para usar el navegador, di qué web abrir.')
  return url
}

const sourceProvider = { gmail: 'gmail', calendar: 'google_calendar' } as const
export function routineGrantsFor(input: RoutineInput, current?: Rule): NonNullable<RoutineInput['grants']> {
  const chosen = input.grants ?? (current && 'grants' in current ? current.grants : undefined) ?? []
  const source = input.trigger.kind === 'event' ? sourceProvider[input.trigger.source] : undefined
  return [...new Set([...chosen, ...(source ? [source] : [])])]
}
