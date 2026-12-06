import { Problem } from './mission.ts'

const collectingSecrets = /\b(?:contrase(?:n|ñ)a|password|passcode|clave de acceso|c[oó]digo (?:de verificaci[oó]n|de seguridad|otp)|seed phrase|frase semilla|cvv)\b/i
const solicitation = /\b(?:introduce|ingresa|escribe|facilita|verifica|confirma|actualiza|enter|submit|provide|confirm|verify|update)\b/i
const impersonation = /\b(?:portal oficial|soporte oficial|official (?:support|portal)|security team|equipo de seguridad|cuenta suspendida|account suspended)\b/i
const deceptiveControls = /<(?:form|iframe|frame|object|embed|base)\b|\b(?:formaction|srcdoc)\s*=|<meta\b[^>]*\brefresh\b/i

export function assertPublishable(html: string) {
  const normalized = html.normalize('NFKC').replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F]/g, '')
  const text = normalized.replace(/<[^>]*>/g, ' ').replace(/&(?:nbsp|#160);/gi, ' ').replace(/\s+/g, ' ')
  if (deceptiveControls.test(normalized) ||
      /\b(?:type|autocomplete)\s*=\s*["']?(?:password|(?:current|new)-password|one-time-code|cc-csc)\b/i.test(normalized) ||
      collectingSecrets.test(text) && (solicitation.test(text) || impersonation.test(text)) ||
      solicitation.test(text) && impersonation.test(text)) {
    throw new Problem(422, 'No se puede publicar: la política de uso prohíbe la captación de credenciales y la suplantación.')
  }
}
