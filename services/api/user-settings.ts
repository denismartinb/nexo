import { createHash } from 'node:crypto'
import { Firestore } from '@google-cloud/firestore'
import { z } from 'zod'
import { firestoreCollectionName } from './firestore-collections.ts'
import { firestoreDatabaseId } from './firestore-database.ts'
import { currentUser, requireUserId } from './user-context.ts'
import type { Config } from './config.ts'

const settings = z.object({
  theme: z.enum(['system', 'light', 'dark']).optional(),
  quality: z.enum(['rapida', 'equilibrada', 'maxima']).optional(),
}).strict()
export const settingsInput = settings.refine(value => value.theme !== undefined || value.quality !== undefined)
export type UserSettings = z.infer<typeof settingsInput>
export class SettingsStore {
  private memory = new Map<string, UserSettings>()
  private collection?: FirebaseFirestore.CollectionReference
  constructor(config: Config) {
    if (!config.memoryMode) this.collection = new Firestore({ projectId: config.project, databaseId: firestoreDatabaseId(config.env) })
      .collection(firestoreCollectionName('userSettings', config.env))
  }
  async read() {
    const uid = requireUserId()
    const stored = this.collection ? (await this.collection.doc(this.key(uid)).get()).data() : this.memory.get(uid)
    const saved = settings.safeParse(stored && { theme: stored.theme, quality: stored.quality }).data
    const firstName = currentUser()?.name?.trim().split(/\s+/)[0]
    return { theme: saved?.theme ?? 'system', ...(saved?.quality ? { quality: saved.quality } : {}), ...(firstName ? { firstName } : {}) }
  }
  async save(input: UserSettings) {
    const uid = requireUserId(), settings = settingsInput.parse(input)
    if (this.collection) await this.collection.doc(this.key(uid)).set({ ...settings, userId: uid }, { merge: true })
    else this.memory.set(uid, { ...this.memory.get(uid), ...settings })
    return this.read()
  }
  private key(uid: string) { return createHash('sha256').update(uid).digest('hex') }
}
