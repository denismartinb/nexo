import { Problem } from './mission.ts'
import { publicHttpsTarget } from './outbound-policy.ts'

const officialLoginHosts = new Map([['endesa', 'www.endesa.com']])

export function loginBrowserTarget(goal: string) {
  const intent = goal.trim().normalize('NFC')
    .replace(/^(?:por favor[,:]?\s+|quiero que\s+|puedes\s+|podr[ií]as\s+)+/i, '')
  const order = /^(?:haz\s+(?:el\s+)?log[ -]?in|inicia\s+sesi[oó]n|identif[ií]cate|(?:entra\s+en|accede\s+a)\s+(?:mi\s+|la\s+)?cuenta)\b/i.exec(intent)
  if (!order) return
  const destination = /^\s+(?:en|a|de)\s+([^\s<>"«»]+)(.*)$/is.exec(intent.slice(order[0].length))
  const clarify = () => new Problem(400, '¿En qué sitio quieres iniciar sesión? Indica su dirección HTTPS.')
  if (!destination || /^\s+(?:o|u)\s+/i.test(destination[2])) throw clarify()
  const target = destination[1].replace(/[),.;!?]+$/, '')
  const value = officialLoginHosts.get(target.toLowerCase()) ?? target
  const explicit = /^https?:\/\//i.test(value)
  if (!explicit && !/^(?:[\p{L}\d-]+\.)+[\p{L}]{2,}(?:[/?#].*)?$/iu.test(value)) throw clarify()
  try {
    const url = publicHttpsTarget(explicit ? value : 'https://' + value)
    if (url.search || value.includes('#') || url.href.length > 800) throw new Error()
    return url.href
  } catch { throw new Problem(400, 'Indica una dirección HTTPS pública, sin parámetros ni credenciales.') }
}
