import { createHash } from 'node:crypto'
import { Firestore } from '@google-cloud/firestore'
import { z } from 'zod'
import { firestoreCollectionName } from './firestore-collections.ts'
import { firestoreDatabaseId } from './firestore-database.ts'
import { currentUser, requireUserId } from './user-context.ts'
import type { Config } from './config.ts'

export const settingsInput = z.object({ theme: z.enum(['system', 'light', 'dark']) }).strict()
export const accountInput = z.object({ memory: z.string().trim().max(1500) }).strict()
export type UserSettings = z.infer<typeof settingsInput>
export class SettingsStore {
  private memory = new Map<string, UserSettings>()
  private account = new Map<string, z.infer<typeof accountInput>>()
  private push = new Map<string, string[]>()
  private collection?: FirebaseFirestore.CollectionReference
  constructor(config: Config) {
    if (!config.memoryMode) this.collection = new Firestore({ projectId: config.project, databaseId: firestoreDatabaseId(config.env) })
      .collection(firestoreCollectionName('userSettings', config.env))
  }
  async read() {
    const uid = requireUserId()
    const stored = this.collection ? (await this.collection.doc(this.key(uid)).get()).data() : this.memory.get(uid)
    const theme = settingsInput.safeParse(stored && { theme: stored.theme }).data?.theme ?? 'system'
    const firstName = currentUser()?.name?.trim().split(/\s+/)[0]
    return { theme, ...(firstName ? { firstName } : {}) }
  }
  async save(input: UserSettings) {
    const uid = requireUserId(), settings = settingsInput.parse(input)
    if (this.collection) await this.collection.doc(this.key(uid)).set({ ...settings, userId: uid }, { merge: true })
    else this.memory.set(uid, settings)
    return this.read()
  }
  async readAccount() {
    const uid = requireUserId()
    const stored = this.collection ? (await this.collection.doc(this.key(uid)).get()).data()?.account : this.account.get(uid)
    return accountInput.safeParse(stored).data ?? { memory: '' }
  }
  async saveAccount(input: z.infer<typeof accountInput>) {
    const uid = requireUserId()
    if (this.collection) await this.collection.doc(this.key(uid)).set({ account: input, userId: uid }, { merge: true })
    else this.account.set(uid, input)
    return input
  }
  async pushSubscriptions() {
    const uid = requireUserId()
    return this.collection ? (await this.collection.doc(this.key(uid)).get()).get('pushEndpoints') as string[] | undefined ?? [] : this.push.get(uid) ?? []
  }
  async changePush(endpoint: string, enabled: boolean) {
    const uid = requireUserId()
    const update = (existing: string[]) => [...existing.filter(item => item !== endpoint), ...(enabled ? [endpoint] : [])].slice(-8)
    if (!this.collection) { this.push.set(uid, update(this.push.get(uid) ?? [])); return }
    const ref = this.collection.doc(this.key(uid))
    await ref.firestore.runTransaction(async tx => {
      const existing = (await tx.get(ref)).get('pushEndpoints') as string[] | undefined
      tx.set(ref, { pushEndpoints: update(existing ?? []), userId: uid }, { merge: true })
    })
  }
  private key(uid: string) { return createHash('sha256').update(uid).digest('hex') }
}
