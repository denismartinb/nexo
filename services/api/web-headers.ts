import { createHash } from 'node:crypto'

export const responseHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
}

export function webHeaders(html: string) {
  const hashes = Array.from(html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi),
    ([, script]) => "'sha256-" + createHash('sha256').update(script.replace(/\r\n?/g, '\n')).digest('base64') + "'")
  return {
    'Cache-Control': 'no-store',
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "default-src 'none'; script-src " + (hashes.join(' ') || "'none'") +
      "; style-src 'unsafe-inline'; font-src 'self' data:; img-src 'self' data:; connect-src 'self'; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  }
}
