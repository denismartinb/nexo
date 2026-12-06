import { createPrivateKey, createPublicKey, sign } from 'node:crypto'
import { z } from 'zod'

const pushPaths: Record<string, RegExp> = {
  'fcm.googleapis.com': /^\/fcm\/send\/[\w.:-]+$/,
  'updates.push.services.mozilla.com': /^\/wpush\/v[12]\/[\w.-]+$/,
  'web.push.apple.com': /^\/Q[A-Za-z0-9_=-]+$/,
}
export const pushEndpoint = z.url().max(2048).refine(value => {
  const url = new URL(value)
  return url.protocol === 'https:' && Object.hasOwn(pushPaths, url.hostname) && pushPaths[url.hostname].test(url.pathname) &&
    !url.port && !url.username && !url.password && !url.hash && !url.search
}, 'El servicio de notificaciones no es compatible.')

const base64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')
export function createWebPush(jwk?: string, contact?: string) {
  if (!jwk && !contact) return
  if (!jwk || !contact || !/^mailto:[^\s@]+@[^\s@]+$/.test(contact)) throw new Error('Configura una clave VAPID P-256 y un contacto mailto.')
  const privateKey = createPrivateKey({ key: JSON.parse(jwk), format: 'jwk' })
  const { x, y, crv } = createPublicKey(privateKey).export({ format: 'jwk' })
  if (crv !== 'P-256' || !x || !y) throw new Error('La clave VAPID debe ser P-256.')
  const publicKey = Buffer.concat([Buffer.from([4]), Buffer.from(x, 'base64url'), Buffer.from(y, 'base64url')]).toString('base64url')
  return {
    publicKey,
    async send(value: string) {
      const endpoint = pushEndpoint.parse(value)
      const claims = { aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 3600, sub: contact }
      const unsigned = base64({ alg: 'ES256', typ: 'JWT' }) + '.' + base64(claims)
      const signature = sign('sha256', Buffer.from(unsigned), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')
      const response = await fetch(endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(3000),
        headers: { Authorization: 'vapid t=' + unsigned + '.' + signature + ',k=' + publicKey, TTL: '600', Urgency: 'normal' } })
      await response.body?.cancel()
      return [404, 410].includes(response.status) ? 'expired' : response.ok ? 'sent' : 'failed'
    },
  }
}
