import { Firestore } from '@google-cloud/firestore'
import type { Mission } from './mission.ts'

export interface Store {
  read(id: string): Promise<Mission | undefined>
  list(): Promise<Mission[]>
  due(at: number): Promise<string[]>
  change<T>(id: string, update: (current: Mission | undefined) => { value: T; mission?: Mission }): Promise<T>
}

export class FirestoreStore implements Store {
  private collection
  constructor(projectId: string, client = new Firestore({ projectId, databaseId: 'nexo' })) {
    this.collection = client.collection('nexo_missions_v1')
  }
  async read(id: string) { return (await this.collection.doc(id).get()).data() as Mission | undefined }
  async list() {
    const query = await this.collection.orderBy('createdAt', 'desc').limit(30).get()
    return query.docs.map(doc => doc.data() as Mission)
  }
  async due(at: number) {
    const query = await this.collection.where('nextRunAt', '>=', 0).where('nextRunAt', '<=', at).limit(2).get()
    return query.docs.map(doc => doc.id)
  }
  async change<T>(id: string, update: (current: Mission | undefined) => { value: T; mission?: Mission }) {
    const doc = this.collection.doc(id)
    return this.collection.firestore.runTransaction(async tx => {
      const { value, mission } = update((await tx.get(doc)).data() as Mission | undefined)
      if (mission) tx.set(doc, mission)
      return value
    })
  }
}
