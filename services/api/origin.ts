export function allowedOrigin(origin: string, host: string | undefined, site: string | undefined) {
  try {
    const url = new URL(origin)
    if (site === 'cross-site') return false
    if (url.host === host) return true
    return site === 'same-origin' && url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  } catch {
    return false
  }
}
