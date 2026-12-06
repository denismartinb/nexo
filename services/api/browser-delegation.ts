import { createHmac } from 'node:crypto'

export function signBrowserDelegation(key: string, session: string, user: string, action: unknown, now = Date.now()) {
  const expires = now + 30_000
  const mac = createHmac('sha256', key).update(JSON.stringify(['nexo-browser-user-v1', session, user, expires, action])).digest('hex')
  return { user, expires, mac }
}
