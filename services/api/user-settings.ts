import { createHash } from 'node:crypto'
import { Firestore } from '@google-cloud/firestore'
import { z } from 'zod'
import { firestoreCollectionName } from './firestore-collections.ts'
import { firestoreDatabaseId } from './firestore-database.ts'
import { currentUser, requireUserId } from './user-context.ts'
import type { Config } from './config.ts'
import { profileInitials, validatePhoto } from './profile-photo.ts'

const settings = z.object({
  theme: z.enum(['system', 'light', 'dark']).optional(),
  palette: z.enum(['brisa', 'grafito', 'musgo']).optional(),
  displayName: z.string().trim().min(1).max(40).optional(),
  quality: z.enum(['rapida', 'equilibrada', 'maxima']).optional(),
  provider: z.enum(['vertex', 'claude']).optional(),
  vertexModel: z.string().min(1).max(100).optional(),
  /** P27: Ajustes › Calidad con `team.ui`. */
  teamQuality: z.enum(['auto', 'maxima', 'ahorro']).optional(),
}).strict()
export const settingsInput = settings.refine(value => Object.values(value).some(item => item !== undefined))
export const accountInput = z.object({ memory: z.string().trim().max(1500) }).strict()
export type UserSettings = z.infer<typeof settingsInput>
export const onboardingInput = z.object({
  name: z.string().trim().min(1).max(100),
  timezone: z.string().min(1).max(100).refine(value => {
    try { Intl.DateTimeFormat('es', { timeZone: value }); return true } catch { return false }
  }),
}).strict()
type Onboarding = z.infer<typeof onboardingInput>
type StoredSettings = Partial<UserSettings & { profile: Onboarding; photo: string | null }>
export class SettingsStore {
  private memory = new Map<string, StoredSettings>()
  private account = new Map<string, z.infer<typeof accountInput>>()
  private collection?: FirebaseFirestore.CollectionReference
  constructor(config: Config) {
    if (!config.memoryMode) this.collection = new Firestore({ projectId: config.project, databaseId: firestoreDatabaseId(config.env) })
      .collection(firestoreCollectionName('userSettings', config.env))
  }
  async read() {
    const stored = await this.stored()
    const saved = settings.safeParse(stored && { theme: stored.theme, palette: stored.palette, displayName: stored.displayName, quality: stored.quality,
      provider: stored.provider, vertexModel: stored.vertexModel, teamQuality: stored.teamQuality }).data
    const displayName = saved?.displayName ?? onboardingInput.safeParse(stored?.profile).data?.name ?? currentUser()?.name
    const firstName = displayName?.trim().split(/\s+/)[0]
    return { theme: saved?.theme ?? 'system', palette: saved?.palette ?? 'brisa', ...(displayName ? { displayName } : {}), ...(saved?.quality ? { quality: saved.quality } : {}),
      ...(saved?.provider ? { provider: saved.provider } : {}), ...(saved?.vertexModel ? { vertexModel: saved.vertexModel } : {}),
      ...(saved?.teamQuality ? { teamQuality: saved.teamQuality } : {}),
      ...(firstName ? { firstName } : {}) }
  }
  async save(input: UserSettings) {
    await this.update(settingsInput.parse(input))
    return this.read()
  }
  async profile() {
    const stored = await this.stored()
    const profile = onboardingInput.safeParse(stored?.profile).data
    return { name: stored?.displayName ?? profile?.name ?? currentUser()?.name ?? '', timezone: profile?.timezone, onboarded: !!profile }
  }
  async finishOnboarding(profile: Onboarding) {
    await this.update({ profile: onboardingInput.parse(profile) })
    return this.profile()
  }
  async avatar() {
    const stored = await this.stored()
    const user = currentUser()
    const name = stored?.displayName ?? onboardingInput.safeParse(stored?.profile).data?.name ?? user?.name
    return { initials: profileInitials(name, user?.email), photo: typeof stored?.photo === 'string' ? stored.photo : null }
  }
  async saveAvatar(photo: string | null) {
    await this.update({ photo: photo === null ? null : validatePhoto(photo) })
    return this.avatar()
  }
  eraseMemory(uid: string) { this.memory.delete(uid); this.account.delete(uid) }
  private async stored() {
    const uid = requireUserId()
    return this.collection ? (await this.collection.doc(this.key(uid)).get()).data() : this.memory.get(uid)
  }
  private async update(data: StoredSettings) {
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
