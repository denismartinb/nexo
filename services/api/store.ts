import { Firestore } from '@google-cloud/firestore'
import type { Mission } from './mission.ts'
import { firestoreDatabaseId } from './firestore-database.ts'
import { firestoreCollectionName } from './firestore-collections.ts'
import { assertVisible, userQuery, visible } from './user-context.ts'

export interface Store {
  read(id: string): Promise<Mission | undefined>
  list(): Promise<Mission[]>
  due(at: number): Promise<string[]>
  change<T>(id: string, update: (current: Mission | undefined) => { value: T; mission?: Mission }): Promise<T>
}

export class MemoryStore implements Store {
  private items = new Map<string, Mission>()
  async read(id: string) { return structuredClone(visible(this.items.get(id))) }
  async list() { return structuredClone([...this.items.values()].filter(visible).sort((a, b) => b.createdAt - a.createdAt)) }
  async due(at: number) {
    return [...this.items.values()].filter(mission => ['queued', 'running', 'waiting'].includes(mission.state) &&
      mission.nextRunAt !== null && mission.nextRunAt <= at)
      .sort((a, b) => a.nextRunAt! - b.nextRunAt!).slice(0, 20).map(mission => mission.id)
  }
  async change<T>(id: string, update: (mission?: Mission) => { value: T; mission?: Mission }) {
    assertVisible(this.items.get(id))
    const { value, mission } = update(structuredClone(this.items.get(id)))
    assertVisible(mission)
    if (mission) this.items.set(id, structuredClone(mission))
    return value
  }
}

export class FirestoreStore implements Store {
  private collection
  constructor(projectId: string, client = new Firestore({ projectId, databaseId: firestoreDatabaseId() })) {
    this.collection = client.collection(firestoreCollectionName('missions'))
  }
  async read(id: string) { return visible((await this.collection.doc(id).get()).data() as Mission | undefined) }
  async list() {
    const query = await userQuery(this.collection).orderBy('createdAt', 'desc').limit(30).get()
    return query.docs.map(doc => doc.data() as Mission)
  }
  async due(at: number) {
    const query = await this.collection.where('state', 'in', ['queued', 'running', 'waiting'])
      .where('nextRunAt', '>=', 0).where('nextRunAt', '<=', at).orderBy('nextRunAt').limit(20).get()
    return query.docs.map(doc => doc.id)
  }
  async change<T>(id: string, update: (current: Mission | undefined) => { value: T; mission?: Mission }) {
    const doc = this.collection.doc(id)
    return this.collection.firestore.runTransaction(async tx => {
      const current = (await tx.get(doc)).data() as Mission | undefined
      assertVisible(current)
      const { value, mission } = update(current)
      assertVisible(mission)
      if (mission) tx.set(doc, mission)
      return value
    })
  }
}
