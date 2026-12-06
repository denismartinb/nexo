import { isIP } from 'node:net'

export function publicHttpsTarget(value: string) {
  const url = new URL(value)
  const host = url.hostname
  if (url.protocol !== 'https:' || url.port || url.username || url.password || !host.includes('.') ||
      host.endsWith('.') || isIP(host) || /\.(?:internal|local|localhost|home\.arpa)$/.test(host)) {
    throw Error('Destino HTTPS público no válido.')
  }
  return url
}

export function publicHttpsRedirect(base: URL, target: string) {
  return publicHttpsTarget(new URL(target, base).href)
}
