import { Problem } from './mission.ts'
import { publicHttpsTarget } from './outbound-policy.ts'

export function loginBrowserTarget(goal: string) {
  const intent = goal.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/^(?:por favor[,:]?\s+|quiero que\s+|puedes\s+|podrias\s+)+/, '')
  if (!/^(?:haz\s+(?:el\s+)?log[ -]?in|inicia\s+sesion|identificate|(?:entra\s+en|accede\s+a)\s+(?:mi\s+|la\s+)?cuenta)\b/.test(intent)) return
  const address = goal.match(/https?:\/\/[^\s<>"»]+/i)?.[0] ??
    /(?:^|[\s(])((?:[\p{L}\d-]+\.)+[\p{L}]{2,}(?:\/[^\s<>"»]*)?)(?=$|[\s),;.!?])/iu.exec(goal)?.[1]
  if (!address) throw new Problem(400, '¿En qué sitio quieres iniciar sesión? Indica su dirección HTTPS.')
  try {
    const value = address.replace(/[),.;!?]+$/, '')
    const url = publicHttpsTarget(/^https?:\/\//i.test(value) ? value : 'https://' + value)
    if (url.search || url.href.length > 800) throw new Error()
    return url.href
  } catch { throw new Problem(400, 'Indica una dirección HTTPS pública, sin parámetros ni credenciales.') }
}
