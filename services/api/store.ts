import { FieldPath, Firestore } from '@google-cloud/firestore'
import { Problem, terminal, type Mission } from './mission.ts'
import { firestoreDatabaseId } from './firestore-database.ts'
import { firestoreCollectionName } from './firestore-collections.ts'
import { assertVisible, requireUserId, userQuery, visible } from './user-context.ts'
import { betaPlan, enforceCount, metered, plans, quotaKey } from './plans.ts'
import { logMissionSignals } from './observability.ts'

const activeStates = ['queued', 'running', 'waiting']
const occupiesSlot = (mission?: Mission) => mission !== undefined && !terminal(mission)
const missionQuota = 'Has alcanzado el límite de 3 misiones simultáneas.'

function recordFirstResponse(previous: Mission | undefined, mission: Mission) {
  if (previous?.firstResponseRecorded || previous?.chat.some(item => item.role === 'assistant') ||
    mission.chat.some(item => item.role === 'assistant')) mission.firstResponseRecorded = true
}

export type MissionPage = { limit: number; before?: { at: number; id: string } }
type Deletion = { deletedAt: number; userId: string; retryAt: number | null; workspace: boolean }
export interface Store {
  read(id: string): Promise<Mission | undefined>
  list(page?: MissionPage): Promise<Mission[]>
  active(): Promise<Mission[]>
  due(at: number): Promise<string[]>
  change<T>(id: string, update: (current: Mission | undefined) => { value: T; mission?: Mission }): Promise<T>
  withWrites?<T>(id: string, work: () => Promise<T>): Promise<T | undefined>
  erase?(id: string): Promise<void>
}

export class MemoryStore implements Store {
  private items = new Map<string, Mission>()
  private deleted = new Map<string, Deletion>()
  private writers = new Map<string, Set<Promise<unknown>>>()
  eraseUser(uid: string) { for (const [id, item] of this.items) if (item.userId === uid) this.items.delete(id) }
  async read(id: string) { return structuredClone(visible(this.items.get(id))) }
  async list(page?: MissionPage) {
    const before = page?.before
    const items = [...this.items.values()].filter(visible).filter(mission => !before || mission.createdAt < before.at ||
      mission.createdAt === before.at && mission.id < before.id)
      .sort((a, b) => b.createdAt - a.createdAt || (page ? b.id.localeCompare(a.id) : 0))
    return structuredClone(page ? items.slice(0, page.limit) : items)
  }
  async due(at: number) {
    return [...this.items.values()].filter(mission => ['queued', 'running', 'waiting'].includes(mission.state) &&
      mission.nextRunAt !== null && mission.nextRunAt <= at)
      .sort((a, b) => a.nextRunAt! - b.nextRunAt!).slice(0, 20).map(mission => mission.id)
  }
  async active() { return (await this.list()).filter(mission => ['queued', 'running', 'waiting'].includes(mission.state)) }
  async change<T>(id: string, update: (mission?: Mission) => { value: T; mission?: Mission }) {
    assertVisible(this.items.get(id))
    const { value, mission } = update(structuredClone(this.items.get(id)))
    assertVisible(mission)
    if (mission && this.deleted.has(id)) throw new Problem(404, 'Misión inexistente.')
    if (mission && metered(mission.userId) && occupiesSlot(mission) && !occupiesSlot(this.items.get(id)))
      enforceCount([...this.items.values()].filter(item => item.userId === mission.userId && occupiesSlot(item)).length,
        plans[betaPlan].concurrentMissions, missionQuota)
    if (mission) {
      recordFirstResponse(this.items.get(id), mission)
      this.items.set(id, structuredClone(mission))
    }
    return value
  }
  async erase(id: string) {
    const userId = requireUserId()
    if (this.deleted.get(id)?.userId === userId) return
    const mission = this.items.get(id)
    if (mission?.userId !== userId) throw new Problem(404, 'Misión inexistente.')
    this.deleted.set(id, { userId, deletedAt: Date.now(), retryAt: Date.now(), workspace: !!mission.project })
    this.items.delete(id)
  }
  async withWrites<T>(id: string, work: () => Promise<T>) {
    if (!visible(this.items.get(id))) return
    const writers = this.writers.get(id) ?? new Set<Promise<unknown>>()
    const operation = Promise.resolve().then(work)
    writers.add(operation)
    this.writers.set(id, writers)
    try { return await operation }
    finally {
      writers.delete(operation)
      if (!writers.size) this.writers.delete(id)
    }
  }
  async purge(id: string, work: (workspace: boolean) => Promise<void>) {
    const deletion = this.deleted.get(id)
    if (!deletion || deletion.retryAt === null) return
    await Promise.allSettled(this.writers.get(id) ?? [])
    await work(deletion.workspace)
    deletion.retryAt = null
  }
  async pendingPurges() {
    return [...this.deleted].filter(([, entry]) => entry.retryAt !== null).map(([id]) => id).slice(0, 10)
  }
}

export class FirestoreStore implements Store {
  private collection
  private quotas
  private observationProject?: string
  constructor(projectId: string, client = new Firestore({ projectId, databaseId: firestoreDatabaseId() }), observe = false) {
    this.collection = client.collection(firestoreCollectionName('missions'))
    this.quotas = client.collection(firestoreCollectionName('accountQuotas'))
    if (observe) this.observationProject = projectId
  }
  async read(id: string) { return visible((await this.collection.doc(id).get()).data() as Mission | undefined) }
  async list(page?: MissionPage) {
    let query = userQuery(this.collection).orderBy('createdAt', 'desc')
    if (page) query = query.orderBy(FieldPath.documentId(), 'desc')
    if (page?.before) query = query.startAfter(page.before.at, page.before.id)
    const snapshot = await query.limit(page?.limit ?? 30).get()
    return snapshot.docs.map(doc => doc.data() as Mission)
  }
  async due(at: number) {
    const query = await this.collection.where('state', 'in', ['queued', 'running', 'waiting'])
      .where('nextRunAt', '>=', 0).where('nextRunAt', '<=', at).orderBy('nextRunAt').limit(20).get()
    return query.docs.map(doc => doc.id)
  }
  async active() {
    const snapshot = await userQuery(this.collection).where('state', 'in', ['queued', 'running', 'waiting']).get()
    return snapshot.docs.map(doc => doc.data() as Mission)
  }
  async change<T>(id: string, update: (current: Mission | undefined) => { value: T; mission?: Mission }) {
    const doc = this.collection.doc(id)
    const result = await this.collection.firestore.runTransaction(async tx => {
      const current = (await tx.get(doc)).data() as Mission | undefined
      const previous = this.observationProject && current ? structuredClone(current) : undefined
      assertVisible(current)
      const { value, mission } = update(current)
      assertVisible(mission)
      if (mission && !current && (await tx.get(this.deletions.doc(id))).exists) throw new Problem(404, 'Misión inexistente.')
      if (mission && metered(mission.userId) && (await tx.get(this.quotas.doc('deleted-' + quotaKey(mission.userId)))).exists)
        throw new Problem(403, 'Esta cuenta se está eliminando.')
      if (mission && metered(mission.userId) && occupiesSlot(mission) && !occupiesSlot(current)) {
        const gate = this.quotas.doc('missions-' + quotaKey(mission.userId))
        await tx.get(gate)
        const active = await tx.get(this.collection.where('userId', '==', mission.userId).where('state', 'in', activeStates)
          .limit(plans[betaPlan].concurrentMissions))
        enforceCount(active.size, plans[betaPlan].concurrentMissions, missionQuota)
        tx.set(gate, { userId: mission.userId })
      }
      if (mission) {
        if (this.observationProject) recordFirstResponse(previous, mission)
        tx.set(doc, mission)
      }
      return { value, mission, previous }
    })
    if (this.observationProject && result.mission) logMissionSignals(this.observationProject, result.previous, result.mission)
    return result.value
  }
  private get deletions() { return this.collection.firestore.collection(this.collection.id + '_purges') }
  async erase(id: string) {
    const userId = requireUserId(), doc = this.collection.doc(id), receipt = this.deletions.doc(id)
    await this.collection.firestore.runTransaction(async tx => {
      const previous = (await tx.get(receipt)).data() as Deletion | undefined
      if (previous?.userId === userId) return
      const mission = (await tx.get(doc)).data() as Mission | undefined
      if (mission?.userId !== userId) throw new Problem(404, 'Misión inexistente.')
      tx.create(receipt, { userId, deletedAt: Date.now(), retryAt: Date.now(), workspace: !!mission.project } satisfies Deletion)
      tx.delete(doc)
    })
  }
  async withWrites<T>(id: string, work: () => Promise<T>) {
    const doc = this.collection.doc(id), writer = this.deletions.doc(id).collection('writers').doc()
    const registered = await this.collection.firestore.runTransaction(async tx => {
      if (!visible((await tx.get(doc)).data() as Mission | undefined)) return false
      tx.create(writer, { startedAt: Date.now() })
      return true
    })
    if (!registered) return
    try { return await work() }
    finally { await writer.delete() }
  }
  async purge(id: string, work: (workspace: boolean) => Promise<void>) {
    const receipt = this.deletions.doc(id)
    const deletion = (await receipt.get()).data() as Deletion | undefined
    if (!deletion || deletion.retryAt === null) return
    if (!(await receipt.collection('writers').limit(1).get()).empty) {
      await receipt.update({ retryAt: Date.now() + 60_000 })
      return
    }
    try {
      await work(deletion.workspace)
      await receipt.update({ retryAt: null })
    } catch {
      await receipt.update({ retryAt: Date.now() + 300_000 })
    }
  }
  async pendingPurges() {
    const snapshot = await this.deletions.where('retryAt', '>', 0).where('retryAt', '<=', Date.now()).orderBy('retryAt').limit(10).get()
    return snapshot.docs.map(doc => doc.id)
  }
}
