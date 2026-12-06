import { randomUUID } from 'node:crypto'
import { Firestore } from '@google-cloud/firestore'
import type { Config } from './config.ts'
import { firestoreCollectionName } from './firestore-collections.ts'
import { firestoreDatabaseId } from './firestore-database.ts'
import { Problem, type Mission } from './mission.ts'
import { betaPlan, plans, quotaKey } from './plans.ts'

type Totals = { spent: number; reserved: number }
export type TokenUsage = { input_tokens?: number; output_tokens?: number; cache_creation_input_tokens?: number; cache_read_input_tokens?: number }
type Entry = { userId: string; day: string; missionId: string; routineId?: string; micros: number }
const date = (at: number) => new Date(at).toISOString().slice(0, 10)
const zero = (): Totals => ({ spent: 0, reserved: 0 })

export class UsageStore {
  private db?: Firestore
  private totals = new Map<string, Totals>()
  private entries = new Map<string, Entry>()
  private config: Config
  private clock: () => number
  constructor(config: Config, clock = Date.now) {
    this.config = config
    this.clock = clock
    if (!config.memoryMode) this.db = new Firestore({ projectId: config.project, databaseId: firestoreDatabaseId(config.env) })
  }
  async begin(mission: Pick<Mission, 'id' | 'userId' | 'routineId'>, estimatedInput: number, maxOutput: number,
    observe?: (micros: number) => Promise<void>) {
    const { NEXO_OPUS_INPUT_MICROS_PER_TOKEN: input, NEXO_OPUS_OUTPUT_MICROS_PER_TOKEN: output } = this.config.env
    const inputRate = Number(input), outputRate = Number(output)
    if (!inputRate || !outputRate) throw new Problem(503, 'Nexo todavía no tiene tarifas configuradas para este modelo.')
    const day = date(this.clock())
    const key = quotaKey(mission.userId) + '-' + day
    const reservation = estimatedInput * inputRate + maxOutput * outputRate
    const db = this.db
    const collection = db?.collection(firestoreCollectionName('accountQuotas', this.config.env))
    const dayRef = collection?.doc('usage-' + key)
    const id = randomUUID()
    const event = db?.collection(firestoreCollectionName('usageEvents', this.config.env)).doc(id)
    const charge = (totals: Totals) => {
      if (totals.spent + totals.reserved + reservation > plans[betaPlan].dailyBudgetMicros)
        throw new Problem(429, 'Has alcanzado el presupuesto diario de Nexo.')
      return { spent: totals.spent, reserved: totals.reserved + reservation }
    }
    if (db && dayRef) await db.runTransaction(async tx => {
      const [snapshot, deleted] = await tx.getAll(dayRef, collection!.doc('deleted-' + quotaKey(mission.userId)))
      if (deleted.exists) throw new Problem(403, 'Esta cuenta se está eliminando.')
      const totals = snapshot.data() as Totals | undefined
      tx.set(dayRef, { ...charge(totals ?? zero()), userId: mission.userId })
    })
    else this.totals.set(key, charge(this.totals.get(key) ?? zero()))
    return async (usage: TokenUsage | undefined, attempted: boolean) => {
      const micros = usage
        ? (Number(usage.input_tokens ?? 0) + Number(usage.cache_creation_input_tokens ?? 0) + Number(usage.cache_read_input_tokens ?? 0)) * inputRate +
          Number(usage.output_tokens ?? 0) * outputRate
        : attempted ? reservation : 0
      const entry: Entry = { userId: mission.userId, day, missionId: mission.id, ...(mission.routineId ? { routineId: mission.routineId } : {}), micros }
      const settle = (totals: Totals) => ({ spent: totals.spent + micros, reserved: Math.max(0, totals.reserved - reservation) })
      let recorded = false
      if (db && dayRef && event) recorded = await db.runTransaction(async tx => {
        const [snapshot, previous] = await tx.getAll(dayRef, event)
        if (previous.exists || !snapshot.exists) return false
        tx.update(dayRef, settle(snapshot.data() as Totals))
        tx.create(event, entry)
        return true
      })
      else if (!this.entries.has(id)) {
        this.totals.set(key, settle(this.totals.get(key) ?? zero()))
        this.entries.set(id, entry)
        recorded = true
      }
      if (recorded && micros > 0) await observe?.(micros)
    }
  }
  async month(userId: string) {
    const month = date(this.clock()).slice(0, 7)
    const entries = this.db
      ? (await this.db.collection(firestoreCollectionName('usageEvents', this.config.env)).where('userId', '==', userId)
        .where('day', '>=', month + '-01').where('day', '<=', month + '-31').get()).docs.map(item => item.data() as Entry)
      : [...this.entries.values()].filter(entry => entry.userId === userId && entry.day.startsWith(month))
    const aggregate = (select: (entry: Entry) => string | undefined) => {
      const items = new Map<string, number>()
      for (const entry of entries) {
        const id = select(entry)
        if (id) items.set(id, (items.get(id) ?? 0) + entry.micros)
      }
      return [...items].map(([id, micros]) => ({ id, micros })).sort((a, b) => b.micros - a.micros)
    }
    return { month, plan: betaPlan, currency: 'USD', billable: false, limits: plans[betaPlan],
      micros: entries.reduce((sum, entry) => sum + entry.micros, 0), missions: aggregate(entry => entry.missionId), routines: aggregate(entry => entry.routineId) }
  }
  eraseMemory(userId: string) {
    for (const [id, entry] of this.entries) if (entry.userId === userId) this.entries.delete(id)
    for (const id of this.totals.keys()) if (id.startsWith(quotaKey(userId) + '-')) this.totals.delete(id)
  }
}
