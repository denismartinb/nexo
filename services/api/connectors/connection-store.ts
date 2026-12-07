import { createHash } from 'node:crypto'
import { Firestore } from '@google-cloud/firestore'
import { firestoreCollectionName } from '../firestore-collections.ts'
import { firestoreDatabaseId } from '../firestore-database.ts'
import { connectorProviderSchema, type ConnectorProvider } from './manifest.ts'

export type ConnectionStatus = 'connected' | 'disconnected' | 'error'

// Metadata stored in Firestore / memory. OAuth tokens are NEVER stored here —
// only `secretRef` pointing to Secret Manager (F2-03 & ARQUITECTURA-OBJETIVO §4).
export type ConnectionRecord = {
  userId: string
  provider: ConnectorProvider
  status: ConnectionStatus
  scopes: string[]
  secretRef?: string
  accountEmail?: string
  accountLabel?: string
  connectedAt?: number
  updatedAt: number
}

export interface ConnectionStore {
  list(uid: string): Promise<ConnectionRecord[]>
  get(uid: string, provider: ConnectorProvider): Promise<ConnectionRecord | undefined>
  save(record: ConnectionRecord): Promise<ConnectionRecord>
  remove(uid: string, provider: ConnectorProvider): Promise<void>
}

function sanitizeRecord(record: ConnectionRecord): ConnectionRecord {
  const provider = connectorProviderSchema.parse(record.provider)
  return {
    userId: record.userId,
    provider,
    status: record.status,
    scopes: [...record.scopes],
    ...(record.secretRef ? { secretRef: record.secretRef } : {}),
    ...(record.accountEmail ? { accountEmail: record.accountEmail } : {}),
    ...(record.accountLabel ? { accountLabel: record.accountLabel } : {}),
    ...(record.connectedAt !== undefined ? { connectedAt: record.connectedAt } : {}),
    updatedAt: record.updatedAt,
  }
}

function docKey(uid: string, provider: ConnectorProvider) {
  return createHash('sha256').update(`${uid}:${provider}`).digest('hex')
}

export class MemoryConnectionStore implements ConnectionStore {
  private readonly records = new Map<string, ConnectionRecord>()
  async list(uid: string) {
    return [...this.records.values()]
      .filter(record => record.userId === uid)
      .map(record => sanitizeRecord(record))
  }
  async get(uid: string, provider: ConnectorProvider) {
    const found = this.records.get(docKey(uid, provider))
    return found && found.userId === uid ? sanitizeRecord(found) : undefined
  }
  async save(record: ConnectionRecord) {
    const clean = sanitizeRecord(record)
    this.records.set(docKey(clean.userId, clean.provider), clean)
    return sanitizeRecord(clean)
  }
  async remove(uid: string, provider: ConnectorProvider) {
    const key = docKey(uid, provider)
    const found = this.records.get(key)
    if (found && found.userId === uid) this.records.delete(key)
  }
}

export class FirestoreConnectionStore implements ConnectionStore {
  private readonly collection
  constructor(projectId: string, env: Record<string, string | undefined> = process.env) {
    this.collection = new Firestore({ projectId, databaseId: firestoreDatabaseId(env) })
      .collection(firestoreCollectionName('userConnections', env))
  }
  async list(uid: string) {
    const snapshot = await this.collection.where('userId', '==', uid).get()
    return snapshot.docs.map(doc => sanitizeRecord(doc.data() as ConnectionRecord))
  }
  async get(uid: string, provider: ConnectorProvider) {
    const data = (await this.collection.doc(docKey(uid, provider)).get()).data() as ConnectionRecord | undefined
    return data && data.userId === uid ? sanitizeRecord(data) : undefined
  }
  async save(record: ConnectionRecord) {
    const clean = sanitizeRecord(record)
    await this.collection.doc(docKey(clean.userId, clean.provider)).set(clean)
    return clean
  }
  async remove(uid: string, provider: ConnectorProvider) {
    const doc = this.collection.doc(docKey(uid, provider))
    const existing = (await doc.get()).data() as ConnectionRecord | undefined
    if (existing && existing.userId === uid) await doc.delete()
  }
}
