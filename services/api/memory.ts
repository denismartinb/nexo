import { createHash } from 'node:crypto'
import { Firestore } from '@google-cloud/firestore'
import { GoogleAuth } from 'google-auth-library'
import type { Config } from './config.ts'
import { firestoreDatabaseId } from './firestore-database.ts'
import { Problem } from './mission.ts'

const limit = 500
const week = 7 * 86_400_000
const normalize = (text: string) => text.normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
export const userKey = (text: string) => createHash('sha256').update(text).digest('hex')

export function safeMemoryText(text: string) {
  const canonical = text.normalize('NFKC').replace(/[\p{Cf}]/gu, '')
  return /^[^\p{Cc}]{1,500}$/u.test(canonical) &&
    !/https?:\/\/|\bwww\.|[\[\]<>]/iu.test(canonical) &&
    !/\b(?:contraseñ\w*|password\w*|passwd|credencial\w*|passphrase|pin|secret\w*|token\w*|bearer|api[ _-]?key|clave|pwd|cvv|cvc|tarjeta|credit card|card number|untrusted|no fiable)\b/iu.test(canonical) &&
    !/(?:\p{Nd}[ .-]*){13,19}|(?:\b(?:sk-|ghp_|github_pat_|AIza)|-----BEGIN|eyJ[A-Za-z0-9_-]{10,}\.)/u.test(canonical)
}

export function explicitPreference(text: string) {
  if (!safeMemoryText(text) || /["'«»`<>]/u.test(text)) return
  const candidate = text.trim().match(/^(?:recuerda(?: que)?|remember(?: that)?)\s+(.+)$/iu)?.[1]
    ?? (/^(?:prefiero\b|i prefer\b|(?:responde |escribe )?siempre en\s|always (?:reply|answer|write) in\s)/iu.test(text.trim()) ? text.trim() : undefined)
  return candidate && safeMemoryText(candidate) ? candidate : undefined
}

export interface Embeddings {
  embed(text: string, task: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY'): Promise<number[]>
}

export class LocalEmbeddings implements Embeddings {
  async embed(text: string) {
    const result = Array<number>(256).fill(0)
    for (const word of normalize(text).split(' ')) {
      if (word) result[parseInt(userKey(word).slice(0, 4), 16) % result.length]!++
    }
    return result
  }
}

export class VertexEmbeddings implements Embeddings {
  private project: string
  private auth: GoogleAuth
  constructor(project: string, auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' })) {
    this.project = project
    this.auth = auth
  }
  async embed(text: string, task: 'RETRIEVAL_DOCUMENT' | 'RETRIEVAL_QUERY') {
    const client = await this.auth.getClient()
    try {
      const { data } = await client.request<{ predictions?: { embeddings?: { values?: number[] } }[] }>({
        url: `https://aiplatform.googleapis.com/v1/projects/${this.project}/locations/global/publishers/google/models/gemini-embedding-001:predict`,
        method: 'POST', timeout: 10_000, retry: false,
        data: { instances: [{ content: text, task_type: task }], parameters: { outputDimensionality: 256 } },
      })
      const values = data.predictions?.[0]?.embeddings?.values
      if (values?.length === 256 && values.every(Number.isFinite)) return values
    } catch {}
    throw new Problem(503, 'La memoria no está disponible en este momento.')
  }
}

type Entry = { id: string; text: string; source: 'user' | 'mission' | 'review'; createdAt: number; lastUsedAt: number; embedding: number[] }
const expose = ({ embedding: _, ...entry }: Entry) => entry
const rank = (a: Entry, b: Entry) => b.lastUsedAt - a.lastUsedAt || b.createdAt - a.createdAt || b.id.localeCompare(a.id)

function cosine(a: number[], b: number[]) {
  let dot = 0, x = 0, y = 0
  for (let i = 0; i < a.length; i++) {
    const u = a[i]!, v = b[i] ?? 0
    dot += u * v; x += u * u; y += v * v
  }
  return dot / (Math.sqrt(x * y) || 1)
}

export class Memories {
  private readonly local = new Map<string, { entries: Entry[]; consolidatedAt: number }>()
  private readonly profiles = new Map<string, string>()
  private readonly db?: Firestore
  private readonly collection: string
  private readonly vectors: Embeddings
  private readonly clock: () => number
  constructor(config: Config, vectors: Embeddings, clock = Date.now) {
    this.vectors = vectors
    this.clock = clock
    this.collection = (config.env.NEXO_COLLECTION_PREFIX ?? '') + 'nexo_users_v1'
    if (!config.memoryMode) this.db = new Firestore({ projectId: config.project, databaseId: firestoreDatabaseId(config.env) })
  }
  private user(uid: string) { return this.db?.collection(this.collection).doc(userKey(uid)) }
  async profile(uid: string, name?: string) {
    const user = this.user(uid)
    if (name && safeMemoryText(name)) {
      if (user) await user.set({ name }, { merge: true })
      else this.profiles.set(uid, name)
      return name
    }
    return user ? (await user.get()).get('name') as string | undefined : this.profiles.get(uid)
  }
  private async entries(uid: string): Promise<Entry[]> {
    const user = this.user(uid)
    return user ? (await user.collection('memory').limit(limit).get()).docs.map(doc => doc.data() as Entry)
      : this.local.get(uid)?.entries ?? []
  }
  private async update<T>(uid: string, change: (entries: Entry[]) => T): Promise<T> {
    const user = this.user(uid)
    const apply = (previous: Entry[], consolidatedAt: number) => {
      const entries = [...previous]
      const result = change(entries)
      const now = this.clock()
      if (now - consolidatedAt >= week) {
        const keys = new Set<string>()
        entries.sort(rank)
        for (let i = 0; i < entries.length;) {
          const key = normalize(entries[i]!.text)
          if (keys.has(key)) entries.splice(i, 1)
          else { keys.add(key); i++ }
        }
        consolidatedAt = now
      }
      return { entries, consolidatedAt, result }
    }
    if (!user) {
      const current = this.local.get(uid)
      const { result, ...next } = apply(current?.entries ?? [], current?.consolidatedAt ?? 0)
      this.local.set(uid, next)
      return result
    }
    const collection = user.collection('memory')
    return this.db!.runTransaction(async tx => {
      const meta = await tx.get(user)
      const before = (await tx.get(collection.limit(limit))).docs.map(doc => doc.data() as Entry)
      const next = apply(before, Number(meta.get('consolidatedAt') ?? 0))
      const byId = new Map(before.map(entry => [entry.id, entry]))
      for (const entry of next.entries) {
        if (entry !== byId.get(entry.id)) tx.set(collection.doc(entry.id), entry)
        byId.delete(entry.id)
      }
      for (const id of byId.keys()) tx.delete(collection.doc(id))
      tx.set(user, { consolidatedAt: next.consolidatedAt, memoryUid: uid,
        memoryDueAt: next.entries.length ? next.consolidatedAt + week : null }, { merge: true })
      return next.result
    })
  }
  async consolidateDue() {
    const now = this.clock()
    const due = this.db ? (await this.db.collection(this.collection).where('memoryDueAt', '>=', 0)
      .where('memoryDueAt', '<=', now).limit(20).get()).docs.map(doc => doc.get('memoryUid') as string)
      : [...this.local].filter(([, state]) => state.entries.length && state.consolidatedAt + week <= now).map(([uid]) => uid)
    await Promise.all(due.map(uid => this.update(uid, () => undefined)))
  }
  async list(uid: string) { return (await this.entries(uid)).map(expose).sort((a, b) => b.createdAt - a.createdAt) }
  async write(uid: string, text: string, source: Entry['source'], replace?: string) {
    text = text.trim()
    if (!safeMemoryText(text) || !normalize(text)) throw new Problem(400, 'No puedo guardar datos sensibles ni contenido no fiable en memoria.')
    const id = userKey(normalize(text))
    const embedding = await this.vectors.embed(text, 'RETRIEVAL_DOCUMENT')
    return this.update(uid, entries => {
      const previous = entries.find(entry => entry.id === (replace ?? id))
      if (replace && !previous) throw new Problem(404, 'Recuerdo inexistente.')
      const existing = entries.find(entry => entry.id === id)
      if (!replace && existing) return { entry: expose(existing), changed: false }
      if (previous) entries.splice(entries.indexOf(previous), 1)
      const now = this.clock()
      const entry = { id, text, source, createdAt: previous?.createdAt ?? now, lastUsedAt: now, embedding }
      if (!existing || id === replace) entries.push(entry)
      if (entries.length > limit) entries.sort(rank).pop()
      return { entry: expose(existing && id !== replace ? existing : entry), changed: true }
    })
  }
  async remove(uid: string, id: string) {
    await this.update(uid, entries => {
      const index = entries.findIndex(entry => entry.id === id)
      if (index < 0) throw new Problem(404, 'Recuerdo inexistente.')
      entries.splice(index, 1)
    })
  }
  async search(uid: string, query: string) {
    const entries = await this.entries(uid)
    if (!entries.length || !safeMemoryText(query)) return []
    const embedding = await this.vectors.embed(query, 'RETRIEVAL_QUERY')
    const best = entries.map(entry => ({ entry, score: cosine(embedding, entry.embedding) }))
      .sort((a, b) => b.score - a.score || rank(a.entry, b.entry)).slice(0, 10)
    const ids = new Set(best.map(({ entry }) => entry.id))
    await this.update(uid, current => {
      for (let i = 0; i < current.length; i++) {
        if (ids.has(current[i]!.id)) current[i] = { ...current[i]!, lastUsedAt: this.clock() }
      }
    })
    return best.map(({ entry }) => expose(entry))
  }
}
