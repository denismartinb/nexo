import { Firestore } from '@google-cloud/firestore'
import { GoogleAuth } from 'google-auth-library'
import { z } from 'zod'
import type { Config } from './config.ts'
import { firestoreDatabaseId } from './firestore-database.ts'
import { type Memories, userKey } from './memory.ts'
import { Problem } from './mission.ts'

const day = 86_400_000
const topics = ['calendar', 'mail', 'routines', 'missions'] as const
type Topic = typeof topics[number]
const topicNames: Record<Topic, string> = {
  calendar: 'preparar la agenda de hoy',
  mail: 'revisar el correo sin leer',
  routines: 'revisar las rutinas fallidas',
  missions: 'revisar las misiones en pausa o espera',
}
const suggestionGoals: Record<Topic, string> = {
  calendar: 'Lee mi calendario de hoy y prepara un resumen de reuniones y posibles preparativos. No cambies eventos.',
  mail: 'Revisa mis correos sin leer y prepara un resumen de lo prioritario. No envíes ni modifiques correos.',
  routines: 'Revisa mis rutinas fallidas y propone cómo resolverlas. No cambies ninguna configuración.',
  missions: 'Revisa mis misiones en pausa o espera y propón próximos pasos. No las reanudes ni realices acciones externas.',
}
const feedback = (topic: Topic) => 'No me interesa que el repaso sugiera ' + topicNames[topic] + '.'
export type ReviewCounts = Partial<Record<Topic, number>>
export interface ReviewConnectors {
  unreadMail(uid: string): Promise<number>
  eventsToday(uid: string, now: number): Promise<number>
}
type Suggestion = { id: string; position: number; topic: Topic; title: string; choice?: 'accept' | 'dismiss' }
type Review = { enabled: boolean; nextAt: number | null; run?: number; suggestions: Suggestion[] }
const initial: Review = { enabled: false, nextAt: null, suggestions: [] }

export async function rankWithVertex(project: string, counts: ReviewCounts, auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' })) {
  const client = await auth.getClient()
  const { data } = await client.request<{ candidates?: { content?: { parts?: { text?: string }[] }; finishReason?: string }[] }>({
    url: `https://aiplatform.googleapis.com/v1/projects/${project}/locations/global/publishers/google/models/gemini-2.5-flash-lite:generateContent`,
    method: 'POST', timeout: 15_000, retry: false,
    data: {
      systemInstruction: { parts: [{ text: 'Prioriza hasta 3 sugerencias para un repaso diario. Recibirás un objeto de categorías con su conteo. Devuelve solo un array JSON de claves presentes, sin repeticiones. No realices acciones.' }] },
      contents: [{ role: 'user', parts: [{ text: JSON.stringify(counts) }] }],
      generationConfig: { maxOutputTokens: 256, responseMimeType: 'application/json', temperature: 0, thinkingConfig: { thinkingBudget: 0 } },
    },
  })
  const candidate = data.candidates?.[0]
  if (candidate?.finishReason !== 'STOP') throw new Error('No se completó el repaso.')
  return z.array(z.enum(topics)).max(3).parse(JSON.parse(candidate.content?.parts?.[0]?.text ?? 'null'))
}

export class DailyReview {
  private readonly db?: Firestore
  private readonly collection: string
  private readonly local = new Map<string, Review>()
  private readonly memory: Memories
  private readonly readCounts: (uid: string, now: number) => Promise<ReviewCounts>
  private readonly rank: (counts: ReviewCounts) => Promise<Topic[]>
  private readonly clock: () => number
  constructor(config: Config, memory: Memories, readCounts: DailyReview['readCounts'], rank: DailyReview['rank'], clock = Date.now) {
    this.memory = memory
    this.readCounts = readCounts
    this.rank = rank
    this.clock = clock
    this.collection = (config.env.NEXO_COLLECTION_PREFIX ?? '') + 'nexo_users_v1'
    if (!config.memoryMode) this.db = new Firestore({ projectId: config.project, databaseId: firestoreDatabaseId(config.env) })
  }
  private doc(uid: string) { return this.db?.collection(this.collection).doc(userKey(uid)) }
  private async read(uid: string) {
    const doc = this.doc(uid)
    if (!doc) return this.local.get(uid) ?? initial
    const [meta, items] = await Promise.all([doc.get(), doc.collection('suggestions').limit(3).get()])
    return { ...(meta.get('review') as Omit<Review, 'suggestions'> | undefined ?? initial),
      suggestions: items.docs.map(item => item.data() as Suggestion).sort((a, b) => (a.position ?? 0) - (b.position ?? 0)) }
  }
  private async update<T>(uid: string, fn: (current: Review) => { next?: Review; value: T }) {
    const doc = this.doc(uid)
    if (!doc) {
      const { next, value } = fn(this.local.get(uid) ?? initial)
      if (next) this.local.set(uid, next)
      return value
    }
    return this.db!.runTransaction(async tx => {
      const snap = await tx.get(doc)
      const collection = doc.collection('suggestions')
      const items = (await tx.get(collection.limit(3))).docs.map(item => item.data() as Suggestion)
      const { next, value } = fn({ ...(snap.get('review') as Omit<Review, 'suggestions'> | undefined ?? initial), suggestions: items })
      if (next) {
        const { suggestions, ...meta } = next
        tx.set(doc, { review: meta, reviewUid: uid }, { merge: true })
        const old = new Map(items.map(item => [item.id, item]))
        for (const item of suggestions) {
          if (item !== old.get(item.id)) tx.set(collection.doc(item.id), item)
          old.delete(item.id)
        }
        for (const id of old.keys()) tx.delete(collection.doc(id))
      }
      return value
    })
  }
  async list(uid: string) {
    const state = await this.read(uid)
    return { enabled: state.enabled, suggestions: state.enabled ? state.suggestions.filter(item => !item.choice)
      .map(({ id, topic, title }) => ({ id, topic, title })) : [] }
  }
  async configure(uid: string, enabled: boolean) {
    await this.update(uid, current => {
      if (current.enabled === enabled) return { value: undefined }
      const now = this.clock()
      return { next: { ...current, enabled, nextAt: enabled ? Math.max(now, current.run === undefined ? now : current.run + day) : null }, value: undefined }
    })
    return this.list(uid)
  }
  async sweep() {
    const now = this.clock()
    const due = this.db ? (await this.db.collection(this.collection).where('review.nextAt', '>=', 0)
      .where('review.nextAt', '<=', now).limit(20).get()).docs.map(doc => doc.get('reviewUid') as string)
      : [...this.local].filter(([, item]) => item.nextAt !== null && item.nextAt <= now).slice(0, 20).map(([uid]) => uid)
    await Promise.all(due.map(uid => this.run(uid, now).catch(() => {
      console.warn(JSON.stringify({ event: 'review.failed' }))
    })))
  }
  private async run(uid: string, now: number) {
    const claimed = await this.update(uid, current => current.enabled && current.nextAt !== null && current.nextAt <= now
      ? { value: true, next: { ...current, nextAt: now + day, run: now } } : { value: false })
    if (!claimed) return
    const [counts, memories] = await Promise.all([this.readCounts(uid, now), this.memory.list(uid)])
    const options = Object.fromEntries(topics.flatMap(topic => {
      const count = counts[topic]
      return count && count > 0 && !memories.some(item => item.text === feedback(topic))
        ? [[topic, Math.min(999, Math.floor(count))]] : []
    })) as ReviewCounts
    const ranked = Object.keys(options).length ? await this.rank(options) : []
    const suggestions = [...new Set(ranked)].filter(topic => options[topic]).slice(0, 3).map((topic, position) => ({
      id: userKey(JSON.stringify([uid, now, topic])), position, topic, title: topicNames[topic][0]!.toUpperCase() + topicNames[topic].slice(1),
    }))
    await this.update(uid, current => ({ value: undefined,
      ...(current.enabled && current.run === now ? { next: { ...current, suggestions } } : {}) }))
  }
  async choose(uid: string, id: string, choice: NonNullable<Suggestion['choice']>, start: (goal: string) => Promise<string>) {
    const topic = await this.update(uid, current => {
      const suggestion = current.enabled && current.suggestions.find(item => item.id === id)
      if (!suggestion) throw new Problem(404, 'Sugerencia inexistente.')
      if (suggestion.choice && suggestion.choice !== choice) throw new Problem(409, 'La sugerencia ya está resuelta.')
      return { value: suggestion.topic, ...(suggestion.choice ? {} : {
        next: { ...current, suggestions: current.suggestions.map(item => item.id === id ? { ...item, choice } : item) },
      }) }
    })
    if (choice === 'dismiss') {
      await this.memory.write(uid, feedback(topic), 'review')
      return { ok: true }
    }
    return { missionId: await start(suggestionGoals[topic]) }
  }
}
