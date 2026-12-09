import { Firestore } from '@google-cloud/firestore'
import { F2AccountData } from './account-f2-data.ts'
import type { Audit } from './audit.ts'
import { eraseBrowserProfile } from './browser-profile-erasure.ts'
import type { Config } from './config.ts'
import { firestoreCollectionName } from './firestore-collections.ts'
import { firestoreDatabaseId } from './firestore-database.ts'
import { exposedRule, type Rule } from './automation-types.ts'
import type { MemoryAutomations } from './automations.ts'
import { Problem, terminal, type Mission } from './mission.ts'
import type { MemoryOutputStore } from './outputs.ts'
import { metered, quotaKey } from './plans.ts'
import { GcsSiteObjects } from './site-release.ts'
import type { MemoryStore } from './store.ts'
import type { StorageQuota } from './storage-quota.ts'
import type { UsageStore } from './usage.ts'
import { requireUserId } from './user-context.ts'
import type { SettingsStore } from './user-settings.ts'
import type { Flags } from './flags.ts'

const collections = ['missions', 'automations', 'automationRuns', 'threads', 'userSettings', 'userMigrations',
  'betaAdmissions', 'accountQuotas', 'usageEvents', 'userFlags'] as const
type Collection = (typeof collections)[number]
type Memory = { missions: MemoryStore; routines: MemoryAutomations; outputs: MemoryOutputStore }

function exportMission(mission: Mission) {
  return { ...mission, decisions: mission.decisions.map(({ proof: _proof, ...decision }) => decision) }
}

export class Accounts {
  /** Banderas por usuario (P02): se exportan y se borran con la cuenta. */
  flags?: Flags
  /** P20: instalaciones de la GitHub App: se exportan y, al borrar la cuenta, se desinstalan. */
  github?: { exportUser(uid: string): Promise<unknown[]>; eraseUser(uid: string): Promise<void> }
  /** P22: datos de las apps publicadas de esta persona (Nexo Data). */
  appsData?: { data: { exportAccount(uid: string): Promise<unknown[]>; eraseAccount(uid: string): Promise<void> } }
  private db?: Firestore
  private config: Config
  private deleted = new Set<string>()
  private memory?: Memory
  private settings: SettingsStore
  private usage: UsageStore
  private storage: StorageQuota
  private audit: Audit
  private f2?: F2AccountData
  private readonly disconnectClaude?: () => Promise<void>
  private readonly eraseCredentials?: (uid: string) => Promise<void>
  constructor(config: Config, settings: SettingsStore, usage: UsageStore, storage: StorageQuota, audit: Audit, memory?: Memory,
    disconnectClaude?: () => Promise<void>, eraseCredentials?: (uid: string) => Promise<void>) {
    this.config = config; this.settings = settings; this.usage = usage; this.storage = storage; this.memory = memory
    this.audit = audit
    this.disconnectClaude = disconnectClaude
    this.eraseCredentials = eraseCredentials
    if (!config.memoryMode) {
      this.db = new Firestore({ projectId: config.project, databaseId: firestoreDatabaseId(config.env) })
      this.f2 = new F2AccountData(this.db, config.env.NEXO_COLLECTION_PREFIX, config.project)
    }
  }
  private collection(name: Collection) { return this.db!.collection(firestoreCollectionName(name, this.config.env)) }
  private marker(uid: string) { return this.collection('accountQuotas').doc('deleted-' + quotaKey(uid)) }
  async isDeleted(uid: string) { return this.db ? (await this.marker(uid).get()).exists : this.deleted.has(uid) }
  private async docs(name: Collection, uid: string) { return (await this.collection(name).where('userId', '==', uid).get()).docs }
  private buckets(id: string) {
    if (!/^[a-f0-9]{64}$/.test(id)) return []
    const flags = this.config.env
    const output = flags.NEXO_OUTPUT_BUCKET ?? 'nexo-agente-artifacts-' + this.config.project
    const objects = [{ bucket: output, prefix: 'outputs/' + id + '/' }]
    if (flags.NEXO_WORKSPACE_BUCKET) objects.push({ bucket: flags.NEXO_WORKSPACE_BUCKET, prefix: 'workspaces/' + id + '/' },
      { bucket: flags.NEXO_WORKSPACE_BUCKET, prefix: 'sites/' + id + '/' })
    if (flags.NEXO_BROWSER_CAPTURE_BUCKET) objects.push({ bucket: flags.NEXO_BROWSER_CAPTURE_BUCKET, prefix: 'captures/' + id + '/' })
    return objects
  }
  async export(uid: string) {
    this.requirePublic(uid)
    const profile = await this.settings.profile()
    const preferences = await this.settings.read()
    const usage = await this.usage.month(uid)
    const audit = await this.audit.exportUser(uid)
    if (!this.db && this.memory) {
      const missions = await this.memory.missions.list()
      const { routines, occurrences } = this.memory.routines.exportUser(uid)
      const flags = await this.flags?.exportUser(uid) ?? {}
      const rolesTrial = await this.flags?.exportRolesTrial(uid)
      const github = await this.github?.exportUser(uid) ?? []
      const apps = await this.appsData?.data.exportAccount(uid) ?? []
      return { profile, preferences, usage, audit, flags, ...(rolesTrial ? { rolesTrial } : {}), github, apps, missions: missions.map(exportMission), routines: routines.map(exposedRule), occurrences,
        files: missions.flatMap(mission => this.memory!.outputs.exportMission(mission.id)) }
    }
    const [missions, routines, occurrences, f2] = await Promise.all([
      this.docs('missions', uid), this.docs('automations', uid), this.docs('automationRuns', uid), this.f2!.export(uid),
    ])
    const files = []
    for (const mission of missions) for (const { bucket, prefix } of this.buckets(mission.id)) {
      const objects = new GcsSiteObjects(bucket)
      for (const { name, generation } of await objects.listVersions(prefix))
        files.push({ key: name, generation, text: await objects.read(name, generation) })
    }
    const flags = await this.flags?.exportUser(uid) ?? {}
    const rolesTrial = await this.flags?.exportRolesTrial(uid)
    const github = await this.github?.exportUser(uid) ?? []
    const apps = await this.appsData?.data.exportAccount(uid) ?? []
    return { profile, preferences, usage, audit, flags, ...(rolesTrial ? { rolesTrial } : {}), github, apps, files, missions: missions.map(doc => exportMission(doc.data() as Mission)),
      routines: routines.map(doc => exposedRule(doc.data() as Rule)), occurrences: occurrences.map(doc => doc.data()), ...f2 }
  }
  async erase(uid: string) {
    if (this.config.identityMode) this.requirePublic(uid)
    else if (this.config.localAccess || uid !== requireUserId()) throw new Problem(403, 'Solo puedes borrar tus propios datos.')
    if (this.db) {
      if (this.config.identityMode) await this.marker(uid).set({ requestedAt: Date.now() }, { merge: true })
      const missions = await this.docs('missions', uid)
      if (missions.some(doc => {
        const mission = doc.data() as Mission
        return !terminal(mission) && mission.lease && mission.lease.until > Date.now()
      })) throw new Problem(409, 'Hay un encargo terminando. Vuelve a intentar borrar la cuenta cuando se detenga.')
      await this.eraseClaude(uid)
      const { NEXO_BROWSER_BUCKET: browserBucket, NEXO_BROWSER_KMS_RING: browserRing } = this.config.env
      if (browserBucket && browserRing) await eraseBrowserProfile(uid, browserBucket, browserRing)
      await this.f2!.erase(uid)
      await this.eraseCredentials?.(uid)
      await this.github?.eraseUser(uid)
      await this.appsData?.data.eraseAccount(uid)
      for (const mission of missions) for (const { bucket, prefix } of this.buckets(mission.id)) await new GcsSiteObjects(bucket).erasePrefix(prefix)
      await this.audit.eraseUser(uid)
      for (const name of collections) {
        const docs = name === 'missions' ? missions : await this.docs(name, uid)
        if (name === 'threads') {
          await Promise.all(docs.map(doc => this.db!.recursiveDelete(doc.ref)))
        } else for (let start = 0; start < docs.length; start += 250) {
          const batch = this.db.batch()
          for (const doc of docs.slice(start, start + 250)) batch.delete(doc.ref)
          await batch.commit()
        }
      }
      return
    }
    await this.eraseClaude(uid)
    await this.eraseCredentials?.(uid)
    await this.github?.eraseUser(uid)
    await this.appsData?.data.eraseAccount(uid)
    if (this.config.identityMode) this.deleted.add(uid)
    await this.audit.eraseUser(uid, this.config.identityMode)
    if (this.memory) {
      for (const mission of await this.memory.missions.list()) this.memory.outputs.eraseMission(mission.id)
      this.memory.missions.eraseUser(uid)
      this.memory.routines.eraseUser(uid)
    }
    this.settings.eraseMemory(uid)
    this.usage.eraseMemory(uid)
    this.storage.eraseMemory(uid)
    await this.flags?.eraseUser(uid)
  }
  private async eraseClaude(uid: string) {
    const env = this.config.env
    if (this.config.identityMode || !env.NEXO_CLAUDE_URL ||
        new URL(env.NEXO_CLAUDE_URL).origin !== 'https://claude.nexo-agente.internal:8443') return
    const unavailable = () => new Problem(503, 'No se pudieron eliminar las credenciales de Claude. Vuelve a intentarlo.')
    if (!env.NEXO_CLAUDE_OWNER_UID) throw unavailable()
    if (uid !== env.NEXO_CLAUDE_OWNER_UID) return
    if (!this.disconnectClaude || env.NEXO_CLAUDE_AUDIENCE !== 'nexo-agente-claude-worker') throw unavailable()
    try { await this.disconnectClaude() }
    catch { throw unavailable() }
  }
  private requirePublic(uid: string) {
    if (!metered(uid)) throw new Problem(403, 'Esta operación está disponible para las cuentas públicas.')
  }
}
