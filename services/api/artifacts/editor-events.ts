import { EventEmitter } from 'node:events'
import { currentUser } from '../user-context.ts'

export const editorUpdates = new EventEmitter()
editorUpdates.setMaxListeners(1000)
export function publishEditorEvent(id: string, event: unknown) {
  const uid = currentUser()?.uid
  // HTTP and mission tools carry a verified principal; never broadcast an
  // unscoped background job into another user's editor stream.
  if (uid) editorUpdates.emit(uid + ':' + id, event)
}
