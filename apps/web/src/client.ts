export const ownerAccessEvent = 'nexo-owner-access-required'

export const ownerAccessMessage = 'Se requiere tu identidad verificada (IAP). Vuelve a iniciar sesión.'
export const userChangedEvent = 'nexo-user-changed'
let sessionUser: string | undefined
export const sessionUserKey = () => sessionUser ?? 'local'

export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch('/v1/' + path, { ...init, cache: 'no-store' })
  const user = response.headers.get('X-Nexo-User')
  if (path === 'health' && user) sessionUser = user
  else if (user && sessionUser && user !== sessionUser) {
    window.dispatchEvent(new Event(userChangedEvent))
    throw new Error('La sesión ha cambiado. Volviendo a abrir Nexo.')
  }
  const isJson = response.headers.get('content-type')?.includes('application/json')
  const data = isJson ? await response.json() as { error?: string; message?: string } : undefined
  const ownerRequired = response.status === 401 || response.status === 403 &&
    data?.error === 'Se requiere la identidad verificada del titular.'
  if (ownerRequired) {
    if (typeof window !== 'undefined') window.dispatchEvent(new Event(ownerAccessEvent))
    throw new Error(ownerAccessMessage)
  }
  if (response.status === 204) return undefined as T
  if (!isJson) throw new Error('No se pudo conectar con Nexo.')
  if (!response.ok) throw new Error(data?.message ?? data?.error ?? 'No se pudo completar la operación.')
  return data as T
}

export function post<T>(path: string, data: unknown, extra?: Record<string, string>) {
  return request<T>(path, { method: 'POST', body: JSON.stringify(data), headers: { 'Content-Type': 'application/json', ...extra } })
}
