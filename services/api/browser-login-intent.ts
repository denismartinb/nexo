import { Problem } from './mission.ts'
import { publicHttpsTarget } from './outbound-policy.ts'

export function loginBrowserIntent(goal: string): { browserUrl: string } | { browserDiscovery: true } | undefined {
  const intent = goal.trim().normalize('NFC')
    .replace(/^(?:por favor[,:]?\s+|quiero que\s+|puedes\s+|podr[ií]as\s+)+/i, '')
  const order = /^(?:haz\s+(?:el\s+)?log[ -]?in|inicia\s+sesi[oó]n|identif[ií]cate|(?:entra\s+en|accede\s+a)\s+(?:mi\s+|la\s+)?cuenta)\b/i.exec(intent)
  if (!order) return
  const destination = /^\s+(?:en|a|de)\s+([^\s<>"«»]+)(.*)$/is.exec(intent.slice(order[0].length))
  const clarify = () => new Problem(400, '¿En qué sitio quieres iniciar sesión? Indica su dirección HTTPS.')
  if (!destination || /^\s+(?:o|u)\s+/i.test(destination[2])) throw clarify()
  const value = destination[1].replace(/[),.;!?]+$/, '')
  const explicit = /^https?:\/\//i.test(value)
  if (!explicit && !/^(?:[\p{L}\d-]+\.)+[\p{L}]{2,}(?:[/?#].*)?$/iu.test(value)) {
    if (!/^[\p{L}\p{N}][\p{L}\p{N}&'’-]*$/u.test(value)) throw clarify()
    return { browserDiscovery: true }
  }
  try {
    const url = publicHttpsTarget(explicit ? value : 'https://' + value)
    if (url.search || value.includes('#') || url.href.length > 800) throw new Error()
    return { browserUrl: url.href }
  } catch { throw new Problem(400, 'Indica una dirección HTTPS pública, sin parámetros ni credenciales.') }
}
