import { randomUUID } from 'node:crypto'
import type { ArtifactRecord, ArtifactVersion } from '../../../packages/contracts/src/artifacts.ts'
import { Problem } from '../mission.ts'
import { RunnerStore } from '../runner-store.ts'
import { requireUserId } from '../user-context.ts'

export type ArtifactDraft = Pick<ArtifactRecord, 'kind' | 'title' | 'content'> & Partial<Pick<ArtifactRecord, 'palette' | 'missionId' | 'routineId'>>
const segment = (value: string) => { if (!/^[\w-]{1,128}$/.test(value)) throw new Problem(400, 'Identificador no válido.'); return value }
export class ArtifactStore {
  readonly db: RunnerStore
  constructor(db: RunnerStore) { this.db = db }
  path(id: string, uid = requireUserId()) { return this.db.user(uid) + '/artifactsV21/' + segment(id) }
  async createArtifact(draft: ArtifactDraft) {
    const record: ArtifactRecord = { ...draft, id: randomUUID(), version: 1, palette: draft.palette ?? 'brisa',
      collaborators: [], link: { enabled: false, perm: 'view' }, updatedAt: Date.now(), summary: 'Primera versión' }
    const path = this.path(record.id)
    await this.db.change(async tx => { tx.set(path, record); tx.set(path + '/versions/1', record) })
    return record
  }
  async readArtifact(id: string, version?: number): Promise<ArtifactRecord> {
    const path = this.path(id) + (version === undefined ? '' : '/versions/' + version)
    const record = await this.db.get<ArtifactRecord>(path)
    if (!record) throw new Problem(404, 'No encontramos este archivo.')
    return record
  }
  async listArtifacts(missionId?: string) {
    return this.db.list<ArtifactRecord>(this.db.user(requireUserId()) + '/artifactsV21',
      missionId ? [{ field: 'missionId', op: '==', value: missionId }] : [])
  }
  async listVersions(id: string): Promise<ArtifactVersion[]> {
    await this.readArtifact(id)
    const values = await this.db.list<ArtifactRecord>(this.path(id) + '/versions')
    return values.sort((a, b) => b.version - a.version).map(({ id, title, version, updatedAt, summary }) => ({ id, title, version, updatedAt, summary }))
  }
  async changeArtifact(id: string, expectedVersion: number, summary: string, update: (current: ArtifactRecord) => ArtifactRecord) {
    const path = this.path(id)
    return this.db.change(async tx => {
      const current = await tx.get<ArtifactRecord>(path)
      if (!current) throw new Problem(404, 'No encontramos este archivo.')
      if (current.version !== expectedVersion) throw new Problem(409, 'El archivo ha cambiado. Ábrelo de nuevo para continuar.')
      const next = { ...update(structuredClone(current)), id, version: current.version + 1, updatedAt: Date.now(), summary }
      // Content is bounded below Firestore's document limit and cannot include undefined.
      if (Buffer.byteLength(JSON.stringify(next)) > 800_000) throw new Problem(413, 'El archivo es demasiado grande.')
      const clean = JSON.parse(JSON.stringify(next)) as ArtifactRecord
      tx.set(path, clean); tx.set(path + '/versions/' + next.version, clean)
      return clean
    })
  }
  async restoreArtifact(id: string, version: number, expectedVersion: number) {
    const snapshot = await this.readArtifact(id, version)
    return this.changeArtifact(id, expectedVersion, 'Restaurada la versión ' + version, current => ({ ...current, content: snapshot.content }))
  }
}
