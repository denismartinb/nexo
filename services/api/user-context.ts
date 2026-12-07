import { AsyncLocalStorage } from 'node:async_hooks'
import type { CollectionReference, Query } from '@google-cloud/firestore'
import { Problem } from './mission.ts'

export type UserIdentity = { uid: string; email: string; name?: string }
export const identityUidPrefix = 'identity:'
const users = new AsyncLocalStorage<UserIdentity>()
export const currentUser = () => users.getStore()
export const enterTestUser = (user: UserIdentity) => users.enterWith(user)
export const asUser = <T>(user: UserIdentity, work: () => T): T => users.run(user, work)
export function requireUserId() {
  const uid = currentUser()?.uid
  if (!uid) throw new Problem(401, 'Se requiere una sesión verificada.')
  return uid
}
// No actor is a trusted internal job, never an HTTP /v1 request.
export function visible<T extends { userId: string }>(document: T | undefined) {
  return document && (!currentUser() || document.userId === currentUser()!.uid) ? document : undefined
}
export function assertVisible(document: { userId: string } | undefined) {
  if (document && !visible(document)) throw new Problem(404, 'Elemento inexistente.')
}
export function userQuery(collection: CollectionReference): Query {
  return currentUser() ? collection.where('userId', '==', currentUser()!.uid) : collection
}
