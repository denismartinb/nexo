import { createHash } from 'node:crypto'
import { Firestore } from '@google-cloud/firestore'
import { z } from 'zod'
import { firestoreCollectionName } from './firestore-collections.ts'
import { firestoreDatabaseId } from './firestore-database.ts'
import { currentUser, requireUserId } from './user-context.ts'
import type { Config } from './config.ts'

export const settingsInput = z.object({
  theme: z.enum(['system', 'light', 'dark']).optional(),
  quality: z.enum(['rapida', 'equilibrada', 'maxima']).optional(),
}).strict().refine(value => value.theme !== undefined || value.quality !== undefined)
export const accountInput = z.object({ memory: z.string().trim().max(1500) }).strict()
export type UserSettings = z.infer<typeof settingsInput>
export const onboardingInput = z.object({
  name: z.string().trim().min(1).max(100),
  timezone: z.string().min(1).max(100).refine(value => {
    try { Intl.DateTimeFormat('es', { timeZone: value }); return true } catch { return false }
  }),
}).strict()
type Onboarding = z.infer<typeof onboardingInput>
export class SettingsStore {
  private memory = new Map<string, Partial<UserSettings & { profile: Onboarding }>>()
  private account = new Map<string, z.infer<typeof accountInput>>()
  private collection?: FirebaseFirestore.CollectionReference
  constructor(config: Config) {
    if (!config.memoryMode) this.collection = new Firestore({ projectId: config.project, databaseId: firestoreDatabaseId(config.env) })
      .collection(firestoreCollectionName('userSettings', config.env))
  }
  async read() {
    const stored = await this.stored()
    const settings = settingsInput.safeParse(stored && { theme: stored.theme, quality: stored.quality }).data
    const theme = settings?.theme ?? 'system'
    const firstName = (onboardingInput.safeParse(stored?.profile).data?.name ?? currentUser()?.name)?.trim().split(/\s+/)[0]
    return { theme, ...(settings?.quality ? { quality: settings.quality } : {}), ...(firstName ? { firstName } : {}) }
  }
  async save(input: UserSettings) {
    await this.update(settingsInput.parse(input))
    return this.read()
  }
  async profile() {
    const profile = onboardingInput.safeParse((await this.stored())?.profile).data
    return { name: profile?.name ?? currentUser()?.name ?? '', timezone: profile?.timezone, onboarded: !!profile }
  }
  async finishOnboarding(profile: Onboarding) {
    await this.update({ profile: onboardingInput.parse(profile) })
    return this.profile()
  }
  eraseMemory(uid: string) { this.memory.delete(uid); this.account.delete(uid) }
  private async stored() {
    const uid = requireUserId()
    return this.collection ? (await this.collection.doc(this.key(uid)).get()).data() : this.memory.get(uid)
  }
  private async update(data: Partial<UserSettings & { profile: Onboarding }>) {
    const uid = requireUserId()
    if (this.collection) await this.collection.doc(this.key(uid)).set({ ...data, userId: uid }, { merge: true })
    else this.memory.set(uid, { ...this.memory.get(uid), ...data })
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
  private key(uid: string) { return createHash('sha256').update(uid).digest('hex') }
}
