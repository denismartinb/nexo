import { createHash } from 'node:crypto'
export function webDocumentPolicy(html: string, googleLogin = false) {
  const hashes = Array.from(html.matchAll(/<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi), match =>
    "'sha256-" + createHash('sha256').update(match[1]).digest('base64') + "'")
  const gis = googleLogin ? ' https://accounts.google.com/gsi/' : ''
  return "script-src 'self' " + hashes.join(' ') + gis + "; style-src 'self' 'unsafe-inline'" + gis +
    "; object-src 'none'; base-uri 'self'; frame-ancestors 'self'; frame-src 'self'" + gis
}
// An independent, opaque HTTP document: its inline scripts cannot access Nexo.
export const generatedPreviewHeaders = {
  'Cache-Control': 'private, no-store',
  'Content-Type': 'text/html; charset=utf-8',
  'Content-Security-Policy': "default-src 'none'; img-src data: blob:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none'; object-src 'none'; sandbox allow-scripts",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
}
