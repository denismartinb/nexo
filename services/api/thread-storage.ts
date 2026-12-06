import { Firestore } from '@google-cloud/firestore'
import { firestoreDatabaseId } from './firestore-database.ts'
import { firestoreCollectionName } from './firestore-collections.ts'
import type { Artifact, Thread } from './conversation.ts'
import { assertVisible, userQuery, visible } from './user-context.ts'

type Mutation<T> = { value: T; thread: Thread; artifact?: Artifact }
type Update<T> = (thread: Thread | undefined, readArtifact: (version: number) => Promise<Artifact | undefined>) => Promise<Mutation<T>>
export interface ThreadStorage {
  list(): Promise<Thread[]>
  read(id: string): Promise<Thread | undefined>
  readArtifact(id: string, version: number): Promise<Artifact | undefined>
  change<T>(id: string, update: Update<T>): Promise<T>
}

export class FirestoreThreadStorage implements ThreadStorage {
  private collection
  constructor(project: string) {
    this.collection = new Firestore({ projectId: project, databaseId: firestoreDatabaseId() }).collection(firestoreCollectionName('threads'))
  }
  private artifact(id: string, version: number) { return this.collection.doc(id).collection(firestoreCollectionName('threadArtifacts')).doc(String(version)) }
  async list() { return (await userQuery(this.collection).orderBy('updatedAt', 'desc').limit(20).get()).docs.map(doc => doc.data() as Thread) }
  async read(id: string) { return visible((await this.collection.doc(id).get()).data() as Thread | undefined) }
  async readArtifact(id: string, version: number) {
    if (!await this.read(id)) return undefined
    return (await this.artifact(id, version).get()).data() as Artifact | undefined
  }
  change<T>(id: string, update: Update<T>) {
    const ref = this.collection.doc(id)
    return this.collection.firestore.runTransaction(async tx => {
      const current = (await tx.get(ref)).data() as Thread | undefined
      assertVisible(current)
      const result = await update(current, async version => (await tx.get(this.artifact(id, version))).data() as Artifact | undefined)
      assertVisible(result.thread)
      if (result.artifact) tx.create(this.artifact(id, result.artifact.version), result.artifact)
      tx.set(ref, result.thread)
      return result.value
    })
  }
}

export class MemoryThreadStorage implements ThreadStorage {
  private threads = new Map<string, Thread>()
  private artifacts = new Map<string, Artifact>()
  private pending = Promise.resolve()
  async list() { return structuredClone([...this.threads.values()].filter(visible).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 20)) }
  async read(id: string) { return structuredClone(visible(this.threads.get(id))) }
  async readArtifact(id: string, version: number) { return await this.read(id) ? structuredClone(this.artifacts.get(id + ':' + version)) : undefined }
  change<T>(id: string, update: Update<T>) {
    const run = this.pending.then(async () => {
      assertVisible(this.threads.get(id))
      const result = await update(await this.read(id), version => this.readArtifact(id, version))
      assertVisible(result.thread)
      this.threads.set(id, structuredClone(result.thread))
      if (result.artifact) this.artifacts.set(id + ':' + result.artifact.version, structuredClone(result.artifact))
      return result.value
    })
    this.pending = run.then(() => {}, () => {})
    return run
  }
}
