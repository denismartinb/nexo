import { lookup } from 'node:dns/promises'
import { request } from 'node:https'
import { BlockList, isIP } from 'node:net'
import type { Observation, Rule } from './automation-types.ts'

const denied = new BlockList()
for (const [subnet, mask] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) denied.addSubnet(subnet, mask)

export function publicAddress(value: string) { return isIP(value) === 4 && !denied.check(value) }

export function monitorUrl(value: string) {
  const url = new URL(value)
  if (url.protocol !== 'https:' || url.port || url.username || url.password || url.hash ||
      !url.hostname.includes('.') || url.hostname.endsWith('.') || isIP(url.hostname)) throw new Error('URL HTTPS pública no válida')
  return url
}

async function safeFetch(value: string) {
  const url = monitorUrl(value)
  const signal = AbortSignal.timeout(7000)
  const addresses = await Promise.race([
    lookup(url.hostname, { all: true, family: 4 }),
    new Promise<never>((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })),
  ])
  if (!addresses.length || addresses.some(({ address }) => !publicAddress(address))) throw new Error('Destino no público')
  const pinned = addresses[0].address
  return new Promise<string>((resolve, reject) => {
    const req = request(url, {
      family: 4, agent: false, signal,
      lookup: (_host, _options, callback) => callback(null, pinned, 4),
      headers: { Accept: 'application/json, text/html;q=0.9', 'User-Agent': 'NexoMonitor/1.0' },
    }, res => {
      if (res.statusCode !== 200) { res.destroy(); reject(new Error('El monitor requiere HTTP 200')); return }
      const chunks: Buffer[] = []
      let size = 0
      res.on('error', reject)
      res.on('data', (chunk: Buffer) => {
        size += chunk.length
        if (size > 256 * 1024) res.destroy(new Error('Respuesta de monitor demasiado grande'))
        else chunks.push(chunk)
      })
      res.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    })
    req.on('error', reject)
    req.end()
  })
}

type Monitor = Extract<Rule['trigger'], { kind: 'monitor' }>

export function observe(trigger: Monitor, text: string): { matched: boolean; value?: Observation['value'] } {
  if (trigger.format === 'html') {
    const matched = text.includes(trigger.expected)
    return { matched, value: matched }
  }
  let value: unknown = JSON.parse(text)
  for (const key of trigger.path ? trigger.path.split('.') : []) {
    value = value !== null && typeof value === 'object' && Object.hasOwn(value, key) ? (value as Record<string, unknown>)[key] : undefined
  }
  if (typeof value === 'number' && Number.isFinite(value) || typeof value === 'boolean') {
    return { matched: String(value) === trigger.expected, value }
  }
  if (typeof value === 'string') return { matched: value === trigger.expected, value: value.slice(0, 240) }
  return { matched: false }
}

export function condition(trigger: Monitor, text: string) { return observe(trigger, text).matched }

export async function evaluate(trigger: Monitor) {
  return observe(trigger, await safeFetch(trigger.url))
}
