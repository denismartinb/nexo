import { isIP } from 'node:net'
import { Problem } from './mission.ts'
import { isConnectorHost } from './connectors/mission-tools.ts'

const normalized = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
const login = /^(?:(?:haz\s+(?:el\s+)?)?log[ -]?in|loguea(?:te|me|r)?|inicia(?:r)?\s+sesion|identifica(?:te|r)?|conecta(?:te|r)?|accede(?:r)?\s+a\s+(?:mi\s+|la\s+)?cuenta|entra(?:r)?\s+en\s+(?:mi\s+|la\s+)?cuenta)\b/
const action = /^(?:abre|abrir|visita|visitar|entra(?:r)?\s+en|navega(?:r)?\s+a|accede(?:r)?\s+a|(?:comprueba|verifica|mira|consulta|descarga|saca|revisa)\s+(?:en|mi|mis|si funciona)|busca(?:r)?\s+en|compra(?:r)?|reserva(?:r)?|rellena(?:r)?|envia(?:r)?\s+el\s+formulario|publica(?:r)?\s+en)\b/
const request = (goal: string) => normalized(goal.trim()).replace(/^(?:por favor[,:]?\s+|quiero que\s+|puedes\s+|podrias\s+)+/, '')
export const wantsLogin = (goal: string) => login.test(request(goal))

const domainPattern = /(?:^|[\s(])((?:[\p{L}\d](?:[\p{L}\d-]*[\p{L}\d])?\.)+[\p{L}]{2,}(?:\/[^\s<>"»]*)?)(?=$|[\s),;.!?])/iu

function extractTargetUrl(text: string) {
  return text.match(/https?:\/\/[^\s<>"»]+/i)?.[0] ?? domainPattern.exec(text)?.[1]
}

function loginDestination(goal: string) {
  const intent = goal.trim().normalize('NFC').replace(/^(?:por favor[,:]?\s+|quiero que\s+|puedes\s+|podr[ií]as\s+)+/i, '')
  const order = login.exec(normalized(intent))
  if (!order) return
  const tail = intent.slice(order[0].length)
  const parts = /^\s+(?:(?:en|a|de)\s+)?([^\s<>"«»]+)(.*)$/is.exec(tail)
  if (!parts || /^\s+(?:o|u)\s+/i.test(parts[2])) return
  const candidate = parts[1].replace(/[),.;!?]+$/, '')
  if (/^https?:\/\//i.test(candidate) || /^(?:[\p{L}\d-]+\.)+[\p{L}]{2,}(?:[/?#].*)?$/iu.test(candidate)) return candidate
}

export function browserTarget(goal: string) {
  const isLogin = wantsLogin(goal)
  if (!isLogin && !action.test(request(goal))) return
  const candidate = isLogin ? loginDestination(goal) : extractTargetUrl(goal)
  if (!candidate) {
    if (isLogin && /https?:\/\//i.test(goal)) throw new Problem(400, '¿En qué sitio quieres iniciar sesión? Indica su dirección HTTPS.')
    return
  }
  try {
    const text = candidate.replace(/[),.;!?]+$/, '')
    const url = new URL(/^https?:\/\//i.test(text) ? text : 'https://' + text)
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || isLogin && text.includes('#') || !url.hostname.includes('.') ||
      isIP(url.hostname) || url.hostname.endsWith('.internal') || url.hostname.endsWith('.local') || url.href.length > 800) throw new Error()
    url.hash = ''
    if (isConnectorHost(url.hostname) && !isLogin && !/^(?:abre|abrir|visita|visitar|navega(?:r)?\s+a)\b/.test(request(goal))) return
    return url.href
  } catch { throw new Problem(400, 'Indica una dirección HTTPS pública, sin parámetros ni credenciales.') }
}
