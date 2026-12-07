import { isIP } from 'node:net'
import { Problem } from './mission.ts'

const normalized = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const login = /^(?:haz\s+(?:el\s+)?log[ -]?in|inicia\s+sesion|identificate|accede\s+a\s+(?:mi\s+|la\s+)?cuenta|entra\s+en\s+(?:mi\s+|la\s+)?cuenta)\b/
const action = /^(?:abre|visita|entra\s+en|navega\s+a|accede\s+a|(?:comprueba|verifica)\s+(?:en|si funciona)|busca\s+en|compra|reserva|rellena|envia\s+el\s+formulario|publica\s+en)\b/
const request = (goal: string) => normalized(goal.trim()).replace(/^(?:por favor[,:]?\s+|quiero que\s+|puedes\s+|podrias\s+)+/, '')
export const wantsLogin = (goal: string) => login.test(request(goal))

function loginDestination(goal: string) {
  const intent = goal.trim().normalize('NFC').replace(/^(?:por favor[,:]?\s+|quiero que\s+|puedes\s+|podr[ií]as\s+)+/i, '')
  const order = login.exec(normalized(intent))
  if (!order) return
  const parts = /^\s+(?:en|a|de)\s+([^\s<>"«»]+)(.*)$/is.exec(intent.slice(order[0].length))
  if (!parts || /^\s+(?:o|u)\s+/i.test(parts[2])) return
  const candidate = parts[1].replace(/[),.;!?]+$/, '')
  if (/^https?:\/\//i.test(candidate) || /^(?:[\p{L}\d-]+\.)+[\p{L}]{2,}(?:[/?#].*)?$/iu.test(candidate)) return candidate
}

export function browserTarget(goal: string) {
  const isLogin = wantsLogin(goal)
  if (!isLogin && !action.test(request(goal))) return
  const candidate = isLogin ? loginDestination(goal) : goal.match(/https?:\/\/[^\s<>"»]+/i)?.[0] ??
      /(?:^|[\s(])((?:[\p{L}\d](?:[\p{L}\d-]*[\p{L}\d])?\.)+[\p{L}]{2,}(?:\/[^\s<>"»]*)?)(?=$|[\s),;.])/iu.exec(goal)?.[1]
  if (!candidate) return
  try {
    const text = candidate.replace(/[),.;!?]+$/, '')
    const url = new URL(/^https?:\/\//i.test(text) ? text : 'https://' + text)
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || isLogin && text.includes('#') || !url.hostname.includes('.') ||
      isIP(url.hostname) || url.hostname.endsWith('.internal') || url.hostname.endsWith('.local') || url.href.length > 800) throw new Error()
    url.hash = ''
    return url.href
  } catch { throw new Problem(400, 'Indica una dirección HTTPS pública, sin parámetros ni credenciales.') }
}

export function loginPage({ url, title, fields, forms }: {
  url: string; title: string; fields: { type: string; label: string }[]; forms: { method: string; target: string }[]
}) {
  const loginLabel = /(?:iniciar sesion|inicio de sesion|identificate|sign[ -]?in|log[ -]?in|acceso clientes)/
  const loginPath = /(?:^|\/)(?:login|signin|identificacion|iniciar-sesion)(?:\/|$)/i
  return fields.some(field => field.type === 'password') ||
    (loginPath.test(new URL(url).pathname) || loginLabel.test(normalized(title))) &&
      (fields.length > 0 || forms.some(form => form.method === 'post'))
}
