// Datos de la app en este navegador (Nexo P21). Un documento por app con versión de esquema y migraciones.
// Dónde se guarda: en el almacenamiento del navegador del sitio publicado (cada app tiene su propio origen).
// En la vista previa privada y en direcciones compartidas el navegador no deja guardar: entonces los datos viven
// solo en memoria y `persistent` es false; la interfaz debe decirlo («Vista previa: los datos no se guardan»).

export type Migration = (data: unknown) => unknown
type KeyValue = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export type StoreOptions<T> = {
  /** Identificador de la app: minúsculas, números y guiones. */
  app: string
  /** Versión del esquema. Súbela al cambiar la forma de los datos y añade la migración que lleva de la anterior a esta. */
  version: number
  initial: T
  /** `migrations[n]` convierte los datos de la versión n - 1 a la n. */
  migrations?: Record<number, Migration>
  /** Para pruebas. Por defecto, el almacenamiento del navegador si se puede usar. */
  storage?: KeyValue | null
}

export type AppStore<T> = {
  readonly persistent: boolean
  read(): T
  write(next: T): void
  update(change: (current: T) => T): T
  /** Copia de los datos en JSON, para que la persona se los lleve. */
  exportJson(): string
  importJson(text: string): T
  /** Borra todos los datos de la app en este navegador. */
  clear(): void
}

export function browserStorage(): KeyValue | null {
  try {
    const storage = globalThis.localStorage
    const probe = 'nexo-app:__probe'
    storage.setItem(probe, '1')
    storage.removeItem(probe)
    return storage
  } catch {
    return null
  }
}

type Saved = { version: number; savedAt: string; data: unknown }

export function createStore<T>({ app, version, initial, migrations = {}, storage = browserStorage() }: StoreOptions<T>): AppStore<T> {
  if (!/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/.test(app)) throw new Error('Identificador de app no válido.')
  if (!Number.isInteger(version) || version < 1) throw new Error('Versión de datos no válida.')
  const key = 'nexo-app:' + app
  let memory: string | null = null
  const get = () => (storage ? storage.getItem(key) : memory)
  const put = (value: string) => {
    if (!storage) { memory = value; return }
    try { storage.setItem(key, value) } catch { throw new Error('No queda espacio para guardar los datos en este navegador.') }
  }

  function migrate(saved: Saved): T {
    if (saved.version > version) throw new Error('Estos datos son de una versión más nueva de la app.')
    let data = saved.data
    for (let next = saved.version + 1; next <= version; next++) {
      const step = migrations[next]
      if (!step) throw new Error('Falta la migración de los datos a la versión ' + next + '.')
      data = step(data)
    }
    return data as T
  }
  function parse(text: string): Saved {
    const value = JSON.parse(text) as Partial<Saved>
    if (!value || typeof value !== 'object' || !Number.isInteger(value.version) || !('data' in value)) throw new Error('Datos no válidos.')
    return value as Saved
  }
  function save(data: T) { put(JSON.stringify({ version, savedAt: new Date().toISOString(), data } satisfies Saved)) }

  let cache: T | undefined
  const store: AppStore<T> = {
    persistent: !!storage,
    read() {
      if (cache !== undefined) return structuredClone(cache)
      const raw = get()
      if (!raw) { cache = structuredClone(initial); return structuredClone(cache) }
      const saved = parse(raw)
      cache = migrate(saved)
      if (saved.version !== version) save(cache)
      return structuredClone(cache)
    },
    write(next) { save(next); cache = structuredClone(next) },
    update(change) { const next = change(store.read()); store.write(next); return structuredClone(next) },
    exportJson() { return JSON.stringify({ app, version, exportedAt: new Date().toISOString(), data: store.read() }, null, 2) },
    importJson(text) {
      const value = parse(text)
      const data = migrate(value)
      store.write(data)
      return structuredClone(data)
    },
    clear() { if (storage) storage.removeItem(key); else memory = null; cache = undefined },
  }
  return store
}
