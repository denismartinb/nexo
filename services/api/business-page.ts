import { lookup } from 'node:dns/promises'
import { request } from 'node:https'
import { publicAddress } from './monitor.ts'
import { publicHttpsRedirect, publicHttpsTarget } from './outbound-policy.ts'

export type BusinessPageReader = (url: string, signal: AbortSignal) => Promise<{ url: string; status: number; body: string }>

export const publicPageMarkup = (body: string) => body
  .replace(/<!--[\s\S]*?(?:-->|$)|<(script|style|title|textarea)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
  .replace(/<(head|template|noscript)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
  .replace(/<([a-z][\w:-]*)\b[^>]*\s(?:hidden(?=\s|=|\/?>)|style\s*=\s*["'][^"'<>]*\b(?:display\s*:\s*none|visibility\s*:\s*hidden)\b)[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')

export const pageTag = () => /<(?:[^"'<>]|"[^"]*"|'[^']*')*>/g

export const publicPageInterstitial = (body: string) =>
  /<title\b[^>]*>\s*(?:one moment(?:,? please)?|just a moment)[\s.…!]*<\/title>/i.test(body)

export async function readAfterInterstitial(url: string, signal: AbortSignal, readPage: BusinessPageReader) {
  const page = await readPage(url, signal)
  return page.status === 200 && publicPageInterstitial(page.body) && !signal.aborted ? readPage(url, signal) : page
}

export const readBusinessPage: BusinessPageReader = async (value, budget) => {
  const signal = AbortSignal.any([budget, AbortSignal.timeout(6500)])
  let url = publicHttpsTarget(value)
  for (let hop = 0; hop <= 3; hop++) {
    signal.throwIfAborted()
    const addresses = await lookup(url.hostname, { all: true, family: 4 })
    signal.throwIfAborted()
    if (!addresses.length || addresses.some(({ address }) => !publicAddress(address))) throw new Error('Destino no público.')
    const result = await new Promise<{ location?: string; status: number; body: string }>((resolve, reject) => {
      const req = request(url, {
        signal, family: 4, agent: false, lookup: (_host, _options, callback) => callback(null, addresses[0].address, 4),
        headers: { Accept: 'text/html, text/plain', 'User-Agent': 'Nexo/1.0' },
      }, res => {
        const status = res.statusCode ?? 0
        if (status < 200 || status >= 300) {
          res.destroy()
          resolve({ status, body: '', ...([301, 302, 303, 307, 308].includes(status) ? { location: res.headers.location } : {}) })
          return
        }
        const type = res.headers['content-type']?.split(';')[0].trim().toLowerCase()
        if (type !== 'text/html' && type !== 'text/plain' && type !== 'application/xhtml+xml') {
          res.destroy()
          resolve({ status, body: '' })
          return
        }
        const chunks: Buffer[] = []
        let size = 0
        res.on('error', reject)
        res.on('data', (chunk: Buffer) => {
          size += chunk.length
          if (size > 2_000_000) res.destroy(new Error('Página demasiado grande.'))
          else chunks.push(chunk)
        })
        res.on('end', () => resolve({ status, body: Buffer.concat(chunks).toString('utf8') }))
      })
      req.on('error', reject)
      req.end()
    })
    if (!result.location) return { url: url.href, status: result.status, body: result.body }
    url = publicHttpsRedirect(url, result.location)
  }
  throw new Error('Demasiadas redirecciones.')
}
