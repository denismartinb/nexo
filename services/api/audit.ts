import { createHash, randomUUID } from 'node:crypto'
import { FieldPath, Firestore } from '@google-cloud/firestore'
import { z } from 'zod'
import type { Config } from './config.ts'
import { firestoreDatabaseId } from './firestore-database.ts'
import { requireUserId } from './user-context.ts'

export type AuditAction = 'mission.decision' | 'canvas.decision' | 'project.release' | 'project.rollback' |
  'browser.decision' | 'browser.completed' | 'browser.submit' | 'email.decision' | 'email.delivery' | 'site.release'
type Entry = { id: string; at: number; actor: string; action: AuditAction; resource: string; result: string; approvedBy?: string }
export const auditCursor = z.object({ at: z.number().int().nonnegative(), id: z.uuid() }).strict()
type Cursor = z.infer<typeof auditCursor>

export function auditCollection(userId: string) {
  return (process.env.NEXO_COLLECTION_PREFIX ?? '') + 'nexo_audit_v1/' +
    createHash('sha256').update(userId).digest('hex') + '/events'
}

export class Audit {
  private db?: Firestore
  private memory = new Map<string, Entry[]>()

  constructor(config: Pick<Config, 'memoryMode' | 'project'>) {
    if (!config.memoryMode) this.db = new Firestore({ projectId: config.project, databaseId: firestoreDatabaseId() })
  }

  async write(action: AuditAction, resource: string, result: string,
    userId = requireUserId(), actor = userId, approvedBy?: string) {
    const entry = { id: randomUUID(), at: Date.now(), actor, action, resource, result, ...(approvedBy ? { approvedBy } : {}) }
    if (this.db) await this.db.collection(auditCollection(userId)).doc(entry.id).create(entry)
    else this.memory.set(userId, [...(this.memory.get(userId) ?? []), entry])
  }

  async read(limit: number, before?: Cursor) {
    const userId = requireUserId()
    let entries: Entry[]
    if (this.db) {
      const query = this.db.collection(auditCollection(userId)).orderBy('at', 'desc').orderBy(FieldPath.documentId(), 'desc')
      const page = before ? query.startAfter(before.at, before.id) : query
      entries = (await page.limit(limit + 1).get()).docs.map(doc => doc.data() as Entry)
    } else {
      entries = (this.memory.get(userId) ?? []).filter(row => !before || row.at < before.at ||
        row.at === before.at && row.id < before.id)
        .sort((a, b) => b.at - a.at || b.id.localeCompare(a.id)).slice(0, limit + 1)
    }
    const last = entries[limit - 1]
    return { entries: entries.slice(0, limit), next: entries.length > limit && last
      ? Buffer.from(JSON.stringify({ at: last.at, id: last.id })).toString('base64url') : null }
  }
}
