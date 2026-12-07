import { FieldPath, Firestore } from '@google-cloud/firestore'
import { Problem, type Mission } from './mission.ts'
import { firestoreDatabaseId } from './firestore-database.ts'
import { firestoreCollectionName } from './firestore-collections.ts'
import { assertVisible, requireUserId, userQuery, visible } from './user-context.ts'

export type MissionPage = { limit: number; before?: { at: number; id: string } }
type Deletion = { deletedAt: number; userId: string; retryAt: number | null; workspace: boolean }
export interface Store {
  read(id: string): Promise<Mission | undefined>
  list(page?: MissionPage): Promise<Mission[]>
  active(): Promise<Mission[]>
  due(at: number): Promise<string[]>
  change<T>(id: string, update: (current: Mission | undefined) => { value: T; mission?: Mission }): Promise<T>
}

export interface MissionStore extends Store {
  erase(id: string): Promise<void>
  withWrites<T>(id: string, work: () => Promise<T>): Promise<T | undefined>
  purge(id: string, work: (workspace: boolean) => Promise<void>): Promise<void>
  pendingPurges(): Promise<string[]>
}

export class MemoryStore implements MissionStore {
  private items = new Map<string, Mission>()
  private deleted = new Map<string, Deletion>()
  private writers = new Map<string, Set<Promise<unknown>>>()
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
    if (mission) this.items.set(id, structuredClone(mission))
    return value
  }
  async erase(id: string) {
    const userId = requireUserId()
    const previous = this.deleted.get(id)
    if (previous?.userId === userId) return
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

export class FirestoreStore implements MissionStore {
  private collection
  constructor(projectId: string, client = new Firestore({ projectId, databaseId: firestoreDatabaseId() })) {
    this.collection = client.collection(firestoreCollectionName('missions'))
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
    return this.collection.firestore.runTransaction(async tx => {
      const current = (await tx.get(doc)).data() as Mission | undefined
      assertVisible(current)
      const { value, mission } = update(current)
      assertVisible(mission)
      if (mission) {
        if (!current && (await tx.get(this.deletions.doc(id))).exists) throw new Problem(404, 'Misión inexistente.')
        tx.set(doc, mission)
      }
      return value
    })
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
      const mission = visible((await tx.get(doc)).data() as Mission | undefined)
      if (!mission) return false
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
