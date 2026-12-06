import { Firestore } from '@google-cloud/firestore'
import type { Config } from './config.ts'
import { firestoreCollectionName } from './firestore-collections.ts'
import { firestoreDatabaseId } from './firestore-database.ts'
import { Problem } from './mission.ts'
import { betaPlan, metered, plans, quotaKey } from './plans.ts'

export class StorageQuota {
  private collection?: FirebaseFirestore.CollectionReference
  private readonly totals = new Map<string, number>()
  private readonly objects = new Map<string, { userId: string; bytes: number }>()
  constructor(config: Config) {
    if (!config.memoryMode) this.collection = new Firestore({ projectId: config.project, databaseId: firestoreDatabaseId(config.env) })
      .collection(firestoreCollectionName('accountQuotas', config.env))
  }
  async reserve(userId: string, objectKey: string, bytes: number) {
    if (!metered(userId)) return
    const owner = 'storage-' + quotaKey(userId)
    const key = 'object-' + quotaKey(userId + ':' + objectKey)
    const charge = (used: number, previous: number) => {
      const next = used + Math.max(0, bytes - previous)
      if (next > plans[betaPlan].storageBytes) throw new Problem(429, 'Has alcanzado el límite de almacenamiento de tu plan.')
      return next
    }
    const col = this.collection
    if (col) return col.firestore.runTransaction(async tx => {
      const total = col.doc(owner), item = col.doc(key)
      const [used, previous, deleted] = await tx.getAll(total, item, col.doc('deleted-' + quotaKey(userId)))
      if (deleted.exists) throw new Problem(403, 'Esta cuenta se está eliminando.')
      const oldSize = Number(previous.get('bytes') ?? 0)
      if (bytes <= oldSize) return
      tx.set(total, { userId, bytes: charge(Number(used.get('bytes') ?? 0), oldSize) })
      tx.set(item, { userId, bytes })
    })
    const previous = this.objects.get(key)?.bytes ?? 0
    if (bytes <= previous) return
    this.totals.set(owner, charge(this.totals.get(owner) ?? 0, previous))
    this.objects.set(key, { userId, bytes })
  }
  eraseMemory(userId: string) {
    for (const [id, item] of this.objects) if (item.userId === userId) this.objects.delete(id)
    this.totals.delete('storage-' + quotaKey(userId))
  }
}
