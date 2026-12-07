import { Resolver } from 'node:dns/promises'
import { request } from 'node:https'
import { BlockList, isIPv4 } from 'node:net'
import { parse } from 'tldts'
import { Problem } from './mission.ts'

const nonPublic = new BlockList()
for (const [network, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) nonPublic.addSubnet(network, bits)

const redirects = new Set([301, 302, 303, 307, 308])
const unsafeTarget = () => new Problem(400, 'La dirección o redirección no es compatible con el navegador seguro.')

function target(value: string, base?: URL) {
  try {
    const url = new URL(value, base)
    const { domain, isIcann, isPrivate } = parse(url.hostname, { allowPrivateDomains: true })
    if (!domain || (!isIcann && !isPrivate) || url.hostname.endsWith('.') || url.protocol !== 'https:' || url.port ||
        url.username || url.password || url.search || url.href.length > 800) throw unsafeTarget()
    return { url, domain }
  } catch { throw unsafeTarget() }
}

type Hop = { status: number; location?: string }
type Network = {
  resolve: (host: string) => Promise<string[]>
  probe: (url: URL, address: string, signal: AbortSignal) => Promise<Hop>
}

function probe(url: URL, address: string, signal: AbortSignal) {
  return new Promise<Hop>((resolve, reject) => {
    const req = request(url, { signal, family: 4, agent: false,
      lookup: (_hostname, _options, callback) => callback(null, address, 4),
      headers: { Accept: '*/*', 'User-Agent': 'NexoBrowser/1.0' },
    }, res => {
      resolve({ status: res.statusCode ?? 502, location: res.headers.location })
      res.destroy()
    })
    req.on('error', reject)
    req.end()
  })
}

export async function resolveBrowserRedirects(value: string, signal?: AbortSignal, network?: Network) {
  const deadline = AbortSignal.timeout(8_000)
  const stop = signal ? AbortSignal.any([signal, deadline]) : deadline
  if (!network) {
    const dns = new Resolver({ timeout: 1500, tries: 1 })
    network = { resolve: host => dns.resolve4(host), probe }
  }
  let { url, domain } = target(value)
  const seen = new Set<string>()
  for (let count = 0; ; count++) {
    const addressWithoutFragment = url.origin + url.pathname
    if (seen.has(addressWithoutFragment)) throw unsafeTarget()
    seen.add(addressWithoutFragment)
    let addresses: string[]
    try {
      stop.throwIfAborted()
      addresses = await network.resolve(url.hostname)
    } catch {
      signal?.throwIfAborted()
      throw new Problem(502, 'No se pudo comprobar la dirección del sitio.')
    }
    if (!addresses.length || addresses.some(address => !isIPv4(address) || nonPublic.check(address))) throw unsafeTarget()
    let response: Hop
    try {
      stop.throwIfAborted()
      response = await network.probe(url, addresses[0], stop)
    }
    catch {
      signal?.throwIfAborted()
      throw new Problem(502, 'No se pudo comprobar la dirección del sitio.')
    }
    if (!redirects.has(response.status)) {
      if (response.status >= 300 && response.status < 400) throw unsafeTarget()
      return url.href
    }
    if (count === 5 || !response.location) throw unsafeTarget()
    const next = target(response.location, url)
    if (next.domain !== domain) throw unsafeTarget()
    if (!response.location.includes('#')) next.url.hash = url.hash
    url = next.url
  }
}
