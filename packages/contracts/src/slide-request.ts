const words = ['cero', 'una', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve',
  'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciseis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte']
const subject = '(?:diapositivas?|slides?|laminas?)'
const quantity = '(\\d{1,4}|un[ao]?|' + words.slice(2).join('|') + ')'
const count = new RegExp('\\b' + quantity + '\\s+' + subject + '\\b')

export function slideRequest(goal: string): { count?: number } | undefined {
  const text = goal.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
  const action = /\b(?:prepara|crea|genera|haz|elabora|disena|monta|entrega|convierte|arma|redacta|dame|quiero|necesito)(?:me)?\b/
  if (!action.test(text) || /\b(?:sin|no (?:quiero|crees|hagas))\s+(?:una?\s+)?(?:presentacion|diapositivas)\b/.test(text)) return
  if (!/\b(?:presentacion|powerpoint|pptx|deck|diapositivas?|slides?|laminas?)\b/.test(text)) return
  if (/\b(?:resume|analiza|revisa|lee|corrige)\b[^.!?]{0,30}\b(?:esta|este) (?:presentacion|deck|powerpoint)\b/.test(text) &&
    !/\b(?:crea|genera|haz|prepara|convierte)(?:me)?\b/.test(text)) return
  const requested = count.exec(text)?.[1]
  return requested ? { count: /^\d/.test(requested) ? Number(requested) : /^un[ao]?$/.test(requested) ? 1 : words.indexOf(requested) } : {}
}
