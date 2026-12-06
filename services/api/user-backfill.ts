import { createHash } from 'node:crypto'
import { FieldPath, Firestore } from '@google-cloud/firestore'
import { firestoreCollectionName } from './firestore-collections.ts'
import type { UserIdentity } from './user-context.ts'

export async function backfillUser(db: Firestore, userId: string, apply = false, env: NodeJS.ProcessEnv = process.env) {
  if (!userId || userId.length > 256 || /[\r\n]/.test(userId)) throw new Error('Indica un userId válido de la aserción IAP.')
  if (!/^agente_/.test(env.NEXO_COLLECTION_PREFIX ?? '')) throw new Error('La migración solo admite colecciones aisladas con prefijo agente_.')
  const totals: Record<string, number> = {}
  for (const name of ['missions', 'threads', 'automations', 'automationRuns'] as const) {
    const collection = db.collection(firestoreCollectionName(name, env))
    totals[name] = 0
    let cursor: string | undefined
    for (;;) {
      let query = collection.orderBy(FieldPath.documentId()).limit(200)
      if (cursor) query = query.startAfter(cursor)
      const page = await query.get()
      for (const doc of page.docs) {
        if (doc.data().userId) continue
        if (!apply) { totals[name]++; continue }
        const changed = await db.runTransaction(async tx => {
          const current = await tx.get(doc.ref)
          if (!current.exists || current.data()?.userId) return false
          tx.update(doc.ref, { userId })
          return true
        })
        if (changed) totals[name]++
      }
      if (page.size < 200) break
      cursor = page.docs.at(-1)!.id
    }
  }
  return totals
}

// First verified login supplies the real IAP sub: never guess a Google uid.
// Only the explicitly configured historical owner may adopt unowned records.
export function legacyOwnerMigration(db: Firestore, email: string | undefined, env: NodeJS.ProcessEnv = process.env) {
  if (email && !/^agente_/.test(env.NEXO_COLLECTION_PREFIX ?? '')) throw new Error('La migración requiere el prefijo aislado agente_.')
  const pending = new Map<string, Promise<void>>()
  return async (user: UserIdentity) => {
    if (!email || user.email !== email.trim().toLowerCase()) return
    let operation = pending.get(user.uid)
    if (!operation) {
      operation = (async () => {
        const marker = db.collection(firestoreCollectionName('userMigrations', env)).doc(createHash('sha256').update(user.uid).digest('hex'))
        if ((await marker.get()).exists) return
        await backfillUser(db, user.uid, true, env)
        await marker.set({ userId: user.uid, completedAt: Date.now() })
      })()
      pending.set(user.uid, operation)
      void operation.catch(() => pending.delete(user.uid))
    }
    await operation
  }
}
