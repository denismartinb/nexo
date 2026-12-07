import { Firestore } from '@google-cloud/firestore'
import { createHash, randomUUID } from 'node:crypto'
import { sendNotification, WebPushError } from 'web-push'
import { z } from 'zod'
import type { EmailProvider } from './email.ts'
import { firestoreCollectionName } from './firestore-collections.ts'
import { firestoreDatabaseId } from './firestore-database.ts'
import type { Mission } from './mission.ts'
import { Problem } from './mission.ts'
import { notificationApproval } from './notification-approval.ts'
import type { Store } from './store.ts'
import type { F1Mission } from './runner-store.ts'
import { deliverAt, isLongMission, LONG_DEFAULTS, shouldPush, type NotifyMode } from '@nexo/contracts/v21'

export const notificationKinds = ['attention', 'completed', 'failed', 'budget'] as const
type Kind = typeof notificationKinds[number]
type AlertKind = Kind | 'milestone'
type Preferences = Record<Kind, boolean>
const defaults: Preferences = { attention: true, completed: true, failed: true, budget: true }
export const preferenceChange = z.object({ kind: z.enum(notificationKinds), enabled: z.boolean() }).strict()
const hosts = /^(?:fcm\.googleapis\.com|android\.googleapis\.com|updates\.push\.services\.mozilla\.com|(?:[a-z0-9-]+\.)?web\.push\.apple\.com|[a-z0-9-]+\.notify\.windows\.com)$/
const pushKey = (bytes: number) => z.string().max(100).refine(value => {
  const decoded = Buffer.from(value, 'base64url')
  return decoded.length === bytes && decoded.toString('base64url') === value && (bytes !== 65 || decoded[0] === 4)
})
export const pushSubscription = z.object({
  endpoint: z.url().max(2000).refine(value => {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash && hosts.test(url.hostname)
  }),
  keys: z.object({ p256dh: pushKey(65), auth: pushKey(16) }).strict(),
}).strict()
type Subscription = z.infer<typeof pushSubscription>
type Profile = { preferences: Preferences; subscriptions: Record<string, Subscription>; mode?: NotifyMode }
type Alert = {
  id: string; kind: AlertKind; decision?: { id: string; version: number };
  runner?: true;
  body?: string;
  digestCount?: number;
  at: number; phase: 'push' | 'email'; claim?: string; opened?: boolean;
}
type Inbox = { uid: string; cursor: number; alerts: Alert[]; lastSent: number | null; nextAt: number | null }
const title: Record<AlertKind, string> = {
  attention: 'Una misión necesita tu atención', completed: 'Misión completada',
  failed: 'No se pudo completar una misión', budget: 'Una misión alcanzó el 80 % de su presupuesto',
  milestone: 'Hay un nuevo hito en tu misión',
}
const priority: Record<AlertKind, number> = { attention: 5, failed: 4, completed: 3, milestone: 2, budget: 1 }
const eventKinds: Record<string, Kind> = {
  'decision.requested': 'attention', 'mission.attention': 'attention', 'attention.requested': 'attention',
  'mission.completed': 'completed', 'mission.failed': 'failed', 'budget.warning': 'budget',
}
const groupMs = 120_000, fallbackMs = 30 * 60_000, leaseMs = 90_000
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const emptyProfile = (): Profile => ({ preferences: { ...defaults }, subscriptions: {} })
function allows(profile: Profile | undefined, kind: AlertKind) {
  const mode = profile?.mode ?? 'all'
  if (kind === 'milestone') return mode !== 'none' && shouldPush(mode === 'important' ? 'needs_me' : LONG_DEFAULTS.notify, 'milestone')
  return (mode === 'all' || mode === 'important' && kind === 'attention') && (profile?.preferences ?? defaults)[kind]
}

function quietEnd(now: number, timezone: string | undefined) {
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: timezone ?? 'UTC', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' })
  const minute = (at: number) => {
    const parts = clock.formatToParts(at)
    return Number(parts.find(part => part.type === 'hour')?.value) * 60 + Number(parts.find(part => part.type === 'minute')?.value)
  }
  const delay = deliverAt(minute(now), LONG_DEFAULTS.quiet)
  if (delay === 'now') return
  const [hour, minutes] = LONG_DEFAULTS.quiet.end.split(':').map(Number)
  const expected = hour * 60 + minutes
  let end = Math.floor(now / 60_000) + delay.inMin
  for (let i = 0; i < 2; i++) {
    const actual = minute(end * 60_000)
    end += ((expected - actual + 2160) % 1440) - 720
  }
  return end * 60_000
}

type Change<T> = (current: T | undefined) => T | undefined
export interface NotificationData {
  profile(uid: string): Promise<Profile | undefined>
  changeProfile(uid: string, change: Change<Profile>): Promise<void>
  changeInbox(id: string, change: Change<Inbox>): Promise<void>
  due(at: number): Promise<string[]>
}
export class MemoryNotifications implements NotificationData {
  private profiles = new Map<string, Profile>()
  private inboxes = new Map<string, Inbox>()
  async profile(uid: string) { return structuredClone(this.profiles.get(uid)) }
  private change<T>(table: Map<string, T>, id: string, update: Change<T>) {
    const value = update(structuredClone(table.get(id)))
    if (value) table.set(id, value)
  }
  async changeProfile(uid: string, update: Change<Profile>) { this.change(this.profiles, uid, update) }
  async changeInbox(id: string, update: Change<Inbox>) { this.change(this.inboxes, id, update) }
  async due(at: number) {
    return [...this.inboxes].filter(([, inbox]) => inbox.nextAt !== null && inbox.nextAt <= at)
      .sort((a, b) => a[1].nextAt! - b[1].nextAt!).slice(0, 20).map(([id]) => id)
  }
}
export class FirestoreNotifications implements NotificationData {
  private db: Firestore
  constructor(projectId: string) { this.db = new Firestore({ projectId, databaseId: firestoreDatabaseId() }) }
  private get profiles() { return this.db.collection(firestoreCollectionName('notificationProfiles')) }
  private get inboxes() { return this.db.collection(firestoreCollectionName('notificationOutbox')) }
  async profile(uid: string) { return (await this.profiles.doc(digest(uid)).get()).data() as Profile | undefined }
  private async change<T>(ref: FirebaseFirestore.DocumentReference, update: Change<T>) {
    await this.db.runTransaction(async tx => {
      const value = update((await tx.get(ref)).data() as T | undefined)
      if (value) tx.set(ref, value)
    })
  }
  changeProfile(uid: string, update: Change<Profile>) { return this.change(this.profiles.doc(digest(uid)), update) }
  changeInbox(id: string, update: Change<Inbox>) { return this.change(this.inboxes.doc(id), update) }
  async due(at: number) {
    const result = await this.inboxes.where('nextAt', '>=', 0).where('nextAt', '<=', at).orderBy('nextAt').limit(20).get()
    return result.docs.map(doc => doc.id)
  }
}

type Payload = { title: string; mission: string; id: string; decision?: { id: string; version: number; safeToApprove: true }; body?: string }
type Push = { publicKey: string; send(subscription: Subscription, payload: Payload): Promise<unknown> }
export function vapid(publicKey?: string, privateKey?: string, subject?: string): Push | undefined {
  if (!publicKey || !privateKey || !subject) return
  const vapidDetails = { subject, publicKey, privateKey }
  return { publicKey, send: (subscription, payload) =>
    sendNotification(subscription, JSON.stringify(payload), { vapidDetails, timeout: 7000, TTL: 1800 }) }
}

function save(inbox: Inbox) {
  const next = inbox.alerts.reduce((when, alert) => Math.min(when, alert.at), Infinity)
  inbox.nextAt = Number.isFinite(next) ? next : null
  return inbox
}

export class Notifications {
  private data: NotificationData
  private store: Pick<Store, 'read'>
  private email: EmailProvider
  private origin?: string
  private push?: Push
  private now: () => number
  private readRunner?: (uid: string, id: string) => Promise<F1Mission | undefined>
  private timezone?: (uid: string) => Promise<string | undefined>
  constructor(data: NotificationData, store: Pick<Store, 'read'>, email: EmailProvider, origin?: string, push?: Push, now = Date.now,
    readRunner?: (uid: string, id: string) => Promise<F1Mission | undefined>,
    timezone?: (uid: string) => Promise<string | undefined>) {
    this.data = data
    this.store = store
    this.email = email
    this.origin = origin
    this.push = push
    this.now = now
    this.readRunner = readRunner
    this.timezone = timezone
  }
  async settings(uid: string) {
    const profile = await this.data.profile(uid)
    return { preferences: profile?.preferences ?? defaults, mode: profile?.mode ?? 'all', publicKey: this.origin ? this.push?.publicKey ?? null : null }
  }
  async mode(uid: string, mode: NotifyMode) {
    await this.data.changeProfile(uid, (profile = emptyProfile()) => ({ ...profile, mode }))
    return this.settings(uid)
  }
  async allowsRoutineResult(uid: string) {
    return !!this.origin && allows(await this.data.profile(uid), 'completed')
  }
  async preference(uid: string, kind: Kind, enabled: boolean) {
    await this.data.changeProfile(uid, (profile = emptyProfile()) => {
      profile.preferences[kind] = enabled
      return profile
    })
    return this.settings(uid)
  }
  async subscribe(uid: string, subscription: Subscription) {
    if (!this.push || !this.origin) throw new Problem(503, 'Las notificaciones del navegador no están disponibles.')
    await this.data.changeProfile(uid, (profile = emptyProfile()) => {
      const key = digest(subscription.endpoint)
      if (!profile.subscriptions[key] && Object.keys(profile.subscriptions).length >= 8) {
        delete profile.subscriptions[Object.keys(profile.subscriptions)[0]]
      }
      profile.subscriptions[key] = subscription
      return profile
    })
  }
  async opened(uid: string, missionId: string, alertId: string) {
    await this.data.changeInbox(missionId, inbox => {
      if (inbox?.uid !== uid) return
      const alert = inbox.alerts.find(item => item.id === alertId)
      if (!alert) return
      if (alert.claim) alert.opened = true
      else inbox.alerts = inbox.alerts.filter(item => item !== alert)
      return save(inbox)
    })
  }
  async capture(mission: Mission) {
    if (!this.origin || !mission.events.some(event => Object.hasOwn(eventKinds, event.type))) return
    const now = this.now()
    await this.data.changeInbox(mission.id, (inbox = { uid: mission.userId, cursor: 0, alerts: [], lastSent: null, nextAt: null }) => {
      const events = mission.events.filter(event => event.id > inbox.cursor && Object.hasOwn(eventKinds, event.type))
      if (!events.length) return
      const candidate = events.findLast(event => {
        const kind = eventKinds[event.type]
        if (kind === 'attention') return mission.state === 'waiting' &&
          (event.type !== 'decision.requested' || mission.decisions.some(decision => !decision.choice && decision.stepId === event.detail))
        return kind === 'budget' || mission.state === kind
      })
      if (!candidate) return
      inbox.cursor = candidate.id
      const kind = eventKinds[candidate.type]
      const pending = candidate.type === 'decision.requested'
        ? mission.decisions.find(decision => !decision.choice && decision.stepId === candidate.detail) : undefined
      inbox.alerts = inbox.alerts.filter(alert => alert.phase !== 'push' || alert.claim)
      inbox.alerts.push({ id: String(candidate.id), kind, phase: 'push', at: Math.max(now, (inbox.lastSent ?? -Infinity) + groupMs),
        ...(kind === 'completed' && mission.routineRun && candidate.detail ? { body: candidate.detail.slice(0, 300) } : {}),
        ...(kind === 'attention' && pending ? { decision: { id: pending.id, version: pending.version } } : {}) })
      return save(inbox)
    })
    await this.deliver(mission.id)
  }
  async sweep() {
    const due = await this.data.due(this.now())
    await Promise.all(due.map(id => this.deliver(id)))
  }
  async captureRunner(mission: F1Mission) {
    const candidate = mission.notificationPending
    if (!this.origin || !candidate) return
    const now = this.now()
    const long = mission.longMission || isLongMission({ estimatedSeconds: mission.estimatedSeconds, openWaits: Number(!!mission.wait) })
    if (candidate.kind === 'milestone' && !long) return
    if (!allows(await this.data.profile(mission.userId), candidate.kind)) return
    const quiet = long ? quietEnd(now, await this.timezone?.(mission.userId)) : undefined
    await this.data.changeInbox(mission.id, (inbox = { uid: mission.userId, cursor: 0, alerts: [], lastSent: null, nextAt: null }) => {
      if (inbox.uid !== mission.userId || inbox.cursor >= candidate.seq) return
      inbox.cursor = candidate.seq
      const digest = quiet !== undefined ? inbox.alerts.find(alert => alert.digestCount && alert.phase === 'push' && !alert.claim) : undefined
      inbox.alerts = inbox.alerts.filter(alert => alert.phase !== 'push' || alert.claim || alert.digestCount)
      const alert: Alert = { id: String(candidate.seq), kind: candidate.kind, runner: true, phase: 'push',
        at: Math.max(quiet ?? now, (inbox.lastSent ?? -Infinity) + groupMs), ...(candidate.body ? { body: candidate.body } : {}) }
      if (digest) {
        digest.digestCount = (digest.digestCount ?? 1) + 1
        if (priority[alert.kind] >= priority[digest.kind]) {
          digest.kind = alert.kind
          if (alert.body) digest.body = alert.body
        }
      } else inbox.alerts.push(quiet === undefined ? alert : { ...alert, digestCount: 1 })
      return save(inbox)
    })
    await this.deliver(mission.id)
  }
  async deliver(id: string) {
    const now = this.now(), token = randomUUID()
    let claimed: { uid: string; alert: Alert } | undefined
    await this.data.changeInbox(id, inbox => {
      claimed = undefined
      if (!inbox) return
      const alert = inbox.alerts.find(item => item.at <= now)
      if (!alert) return
      if (alert.phase === 'push' && inbox.lastSent !== null && inbox.lastSent + groupMs > now) {
        alert.at = inbox.lastSent + groupMs
        return save(inbox)
      }
      if (alert.phase === 'push') inbox.lastSent = now
      alert.claim = token
      alert.at = now + leaseMs
      if (!alert.opened) claimed = { uid: inbox.uid, alert }
      else inbox.alerts = inbox.alerts.filter(item => item !== alert)
      return save(inbox)
    })
    if (!claimed) return
    const { uid, alert } = claimed
    const [mission, runnerMission, profile] = await Promise.all([
      alert.runner ? undefined : this.store.read(id), alert.runner ? this.readRunner?.(uid, id) : undefined, this.data.profile(uid),
    ])
    const target = mission ?? runnerMission
    const pending = alert.decision && mission?.decisions.find(decision =>
      decision.id === alert.decision?.id && decision.version === alert.decision.version && !decision.choice)
    const eligible = target?.userId === uid && allows(profile, alert.kind) &&
      (alert.kind !== 'attention' || runnerMission?.state === 'waiting_user' && runnerMission.attentionCount > 0 ||
        mission?.state === 'waiting' && (!alert.decision || pending))
    let fallbackAt: number | undefined
    if (eligible) {
      const body = [alert.body, alert.digestCount && alert.digestCount > 1
        ? `${alert.digestCount} novedades mientras no estabas.` : undefined].filter(Boolean).join(' ')
      const payload: Payload = { title: title[alert.kind], mission: id, id: alert.id,
        ...(mission && pending && notificationApproval(mission, pending, this.now())
          ? { decision: { id: pending.id, version: pending.version, safeToApprove: true } } : {}),
        ...(body ? { body } : {}) }
      const sent = alert.phase === 'push' && this.push ? await this.deliverPush(uid, profile, payload) : false
      if (sent && target.notificationEmail) fallbackAt = this.now() + fallbackMs
      else if (!sent && target.notificationEmail && this.origin) {
        const link = new URL('/chat?m=' + id, this.origin).href
        try { await this.email.send({ to: target.notificationEmail, subject: payload.title, body: payload.body ? payload.body + '\n\n' + link : link }) }
        catch { fallbackAt = this.now() + groupMs }
      }
    }
    await this.data.changeInbox(id, inbox => {
      const current = inbox?.alerts.find(item => item.claim === token)
      if (!inbox || !current) return
      if (fallbackAt !== undefined && !current.opened) {
        current.at = fallbackAt
        current.phase = 'email'
        delete current.claim
      } else inbox.alerts = inbox.alerts.filter(item => item !== current)
      return save(inbox)
    })
  }
  private async deliverPush(uid: string, profile: Profile | undefined, payload: Payload) {
    const results = await Promise.all(Object.entries(profile?.subscriptions ?? {}).map(async ([key, subscription]) => {
      try { await this.push!.send(subscription, payload); return true }
      catch (error) {
        if (error instanceof WebPushError && [404, 410].includes(error.statusCode)) {
          await this.data.changeProfile(uid, current => {
            if (!current || JSON.stringify(current.subscriptions[key]) !== JSON.stringify(subscription)) return
            delete current.subscriptions[key]
            return current
          })
        }
        return false
      }
    }))
    return results.includes(true)
  }
}
