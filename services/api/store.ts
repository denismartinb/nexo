import { FieldPath, Firestore } from '@google-cloud/firestore'
import { Problem, terminal, type Mission } from './mission.ts'
import { firestoreDatabaseId } from './firestore-database.ts'
import { firestoreCollectionName } from './firestore-collections.ts'
import { assertVisible, userQuery, visible } from './user-context.ts'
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
export interface Store {
  read(id: string): Promise<Mission | undefined>
  list(page?: MissionPage): Promise<Mission[]>
  active(): Promise<Mission[]>
  due(at: number): Promise<string[]>
  change<T>(id: string, update: (current: Mission | undefined) => { value: T; mission?: Mission }): Promise<T>
}

export class MemoryStore implements Store {
  private items = new Map<string, Mission>()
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
    if (mission && metered(mission.userId) && occupiesSlot(mission) && !occupiesSlot(this.items.get(id)))
      enforceCount([...this.items.values()].filter(item => item.userId === mission.userId && occupiesSlot(item)).length,
        plans[betaPlan].concurrentMissions, missionQuota)
    if (mission) {
      recordFirstResponse(this.items.get(id), mission)
      this.items.set(id, structuredClone(mission))
    }
    return value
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
}
