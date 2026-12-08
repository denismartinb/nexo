// Datos de la app en Nexo Data (Nexo P22): un backend por app publicada, con acceso por email y código.
// Publicada en su dirección propia, los datos viven en el servidor (se ven en cualquier dispositivo con la misma cuenta
// y nadie más los ve). En la vista previa no hay servidor: los mismos métodos funcionan con `createStore` en este
// navegador (`mode: 'local'`) y la interfaz debe decirlo. Lee DATA.md.
import { createStore, type AppStore } from './store'

export type Item = { id: string; createdAt: number; updatedAt: number; [field: string]: unknown }
export type Status = { mode: 'server'; email: string; labels: string[] } | { mode: 'login' } | { mode: 'local'; persistent: boolean }
type Local = Record<string, Item[]>

export class DataError extends Error {
  readonly status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}

export type AppData = {
  status(): Promise<Status>
  /** Pide un código por email. Solo llega si el dueño de la app le dio acceso a esa dirección. */
  requestCode(email: string): Promise<void>
  verifyCode(email: string, code: string): Promise<void>
  logout(): Promise<void>
  list(collection: string): Promise<Item[]>
  /** Con `id`, crear es idempotente (un doble clic no duplica). */
  create(collection: string, data: Record<string, unknown>, id?: string): Promise<Item>
  update(collection: string, id: string, data: Record<string, unknown>): Promise<Item>
  remove(collection: string, id: string): Promise<void>
  /** Categoría sugerida (modelo o reglas del servidor). En local no hay: devuelve `undefined` y la persona elige. */
  classify(text: string): Promise<{ label: string; source: 'model' | 'rules' } | undefined>
  /** JSON con todos los datos de la persona, para descargar. */
  exportJson(): Promise<string>
  /** Borra todos los datos de la persona en esta app. */
  eraseMe(): Promise<void>
}

export function createData({ app, collections, fetcher = (input, init) => fetch(input, init), store }: {
  app: string; collections: string[]
  fetcher?: (input: string, init?: RequestInit) => Promise<Response>
  /** Para pruebas: el almacén local. Por defecto, `createStore` del navegador. */
  store?: AppStore<Local>
}): AppData {
  const local = store ?? createStore<Local>({ app, version: 1, initial: Object.fromEntries(collections.map(name => [name, []])) })
  let mode: 'server' | 'local' | undefined

  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await fetcher('/api/' + path, { credentials: 'same-origin', ...init,
      headers: init.body ? { 'Content-Type': 'application/json' } : undefined })
    if (response.status === 204) return undefined as T
    const body = await response.json().catch(() => ({})) as { error?: { message?: string } }
    if (!response.ok) throw new DataError(response.status, body.error?.message ?? 'No se pudo completar la operación.')
    return body as T
  }
  const send = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
  const now = () => Date.now()
  const newId = () => globalThis.crypto.randomUUID()

  const data: AppData = {
    async status() {
      try {
        const me = await call<{ email: string; labels: string[] }>('me')
        mode = 'server'
        return { mode: 'server', email: me.email, labels: me.labels }
      } catch (error) {
        if (error instanceof DataError && error.status === 401) { mode = 'server'; return { mode: 'login' } }
        mode = 'local'
        return { mode: 'local', persistent: local.persistent }
      }
    },
    async requestCode(email) { await call('auth/code', send('POST', { email })) },
    async verifyCode(email, code) { await call('auth/verify', send('POST', { email, code })) },
    async logout() { await call('auth/logout', send('POST')) },
    async list(collection) {
      if (mode === 'server') return (await call<{ items: Item[] }>('data/' + collection)).items
      return local.read()[collection] ?? []
    },
    async create(collection, fields, id) {
      if (mode === 'server') return call<Item>('data/' + collection, send('POST', { data: fields, ...(id ? { id } : {}) }))
      const existing = id ? (local.read()[collection] ?? []).find(item => item.id === id) : undefined
      if (existing) return existing
      const item: Item = { ...fields, id: id ?? newId(), createdAt: now(), updatedAt: now() }
      local.update(all => ({ ...all, [collection]: [...(all[collection] ?? []), item] }))
      return item
    },
    async update(collection, id, fields) {
      if (mode === 'server') return call<Item>('data/' + collection + '/' + encodeURIComponent(id), send('PUT', { data: fields }))
      let updated: Item | undefined
      local.update(all => ({ ...all, [collection]: (all[collection] ?? []).map(item =>
        item.id === id ? (updated = { ...fields, id, createdAt: item.createdAt, updatedAt: now() }) : item) }))
      if (!updated) throw new DataError(404, 'No encontrado.')
      return updated
    },
    async remove(collection, id) {
      if (mode === 'server') { await call('data/' + collection + '/' + encodeURIComponent(id), send('DELETE')); return }
      local.update(all => ({ ...all, [collection]: (all[collection] ?? []).filter(item => item.id !== id) }))
    },
    async classify(text) {
      if (mode !== 'server') return undefined
      return call<{ label: string; source: 'model' | 'rules' }>('classify', send('POST', { text }))
    },
    async exportJson() {
      if (mode === 'server') return JSON.stringify(await call('export'), null, 2)
      return local.exportJson()
    },
    async eraseMe() {
      if (mode === 'server') { await call('me', send('DELETE')); return }
      local.clear()
    },
  }
  return data
}
