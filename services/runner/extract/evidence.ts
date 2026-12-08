import type { Offer } from './constraints.ts'

/**
 * P12 · ¿Precio verificado u orientativo? Sin API de precios aprobada (§8.1, pregunta 28), un precio solo es
 * «verificado» si una página o el navegador, consultados en esta misión y hace poco, muestran ese mismo importe, las
 * fechas y las personas pedidas. Todo lo demás (resumen de búsqueda, listado «desde», página sin fechas) es
 * «orientativo», y así se etiqueta. No se acepta un precio porque el agente lo diga.
 */
export type Seen = { at: number; via: 'página' | 'búsqueda' | 'navegador'; text?: string; url?: string }
export type PriceEvidence = { status: 'verificado' | 'orientativo'; reason: string }
export type EvidenceStay = { checkIn?: string; checkOut?: string; people?: number }

export const MAX_EVIDENCE_AGE_MS = 6 * 3_600_000
const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

/** Formas en que una página puede escribir un importe: 84, 84,00, 84.00, 1.299, 1299, 1 299, 64,9 / 64,90. */
export function amountForms(amount: number): string[] {
  const whole = Math.trunc(amount)
  const cents = Math.round((amount - whole) * 100)
  const grouped = (sep: string) => String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, sep)
  const ints = [...new Set([String(whole), grouped('.'), grouped(' '), grouped(' '), grouped(' '), grouped(',')])]
  if (cents === 0) return [...new Set([...ints, ...ints.flatMap(i => [i + ',00', i + '.00'])])]
  const two = String(cents).padStart(2, '0')
  const forms = ints.flatMap(i => [i + ',' + two, i + '.' + two])
  if (two.endsWith('0')) forms.push(...ints.flatMap(i => [i + ',' + two[0], i + '.' + two[0]]))
  return [...new Set(forms)]
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export function showsAmount(text: string, amount: number) {
  return amountForms(amount).some(form => new RegExp(`(?<![\\d.,])${escape(form)}(?![\\d]|[.,]\\d)`).test(text))
}

/** La fecha aparece en la URL o en el texto (ISO, 12/12/2026, «12 de diciembre», «12 dic»). */
export function showsDate(haystack: string, isoDate: string) {
  const [y, m, d] = isoDate.split('-').map(Number)
  const day = String(d), dd = String(d).padStart(2, '0'), mm = String(m).padStart(2, '0')
  const lower = haystack.toLowerCase()
  if (lower.includes(isoDate) || lower.includes(`${dd}/${mm}/${y}`) || lower.includes(`${day}/${m}/${y}`) || lower.includes(`${dd}-${mm}-${y}`)) return true
  return new RegExp(`(?<!\\d)0?${day}\\s*(?:de\\s+)?${MONTHS[m - 1]}`).test(lower)
}

/** Las personas aparecen en la URL o en el texto (personas=3, adults=3, «3 personas», «3 adultos», «para 3»). */
export function showsPeople(haystack: string, people: number) {
  const lower = haystack.toLowerCase()
  const param = /(?:personas|adultos|adults|group_adults|guests|huespedes|huéspedes|ocupantes|pax)=(\d+)/g
  const counts = [...lower.matchAll(param)].map(m => +m[1])
  // Si la URL dice para cuántas personas es, manda la URL.
  if (counts.length) return counts.includes(people) && counts.every(n => n === people)
  // «hasta 3 personas» o «máximo 3» es la capacidad, no para cuántos es el precio.
  return new RegExp(`(?<!(?:hasta|máximo|maximo|max\\.?|capacidad(?: de| para)?)\\s+)(?<!\\d)${people}\\s*(?:personas|adultos|adults|huéspedes|huespedes|pax|viajeros)\\b|para\\s+${people}(?!\\d)(?!\\s*(?:habitaci|noche))`).test(lower)
}

export function priceEvidence(offer: Offer, stay: EvidenceStay | undefined, seen: Seen | undefined, now = Date.now()): PriceEvidence {
  const orient = (reason: string): PriceEvidence => ({ status: 'orientativo', reason })
  if (!offer.price) return orient('Sin precio en la fuente.')
  if (!seen) return orient('La fuente no se ha consultado en esta misión.')
  if (seen.via === 'búsqueda') return orient('Solo aparece en la búsqueda; falta abrir la página.')
  if (now - seen.at > MAX_EVIDENCE_AGE_MS) return orient('La consulta tiene más de 6 horas.')
  const text = seen.text ?? ''
  const haystack = (seen.url ?? offer.url) + '\n' + text
  if (!text || !showsAmount(text, offer.price.amount)) return orient('La página consultada no muestra ese importe.')
  if (offer.kind !== 'product') {
    if (stay?.checkIn && !showsDate(haystack, stay.checkIn)) return orient('La página no muestra el precio para la fecha de entrada pedida.')
    if (stay?.checkOut && offer.kind === 'lodging' && !showsDate(haystack, stay.checkOut)) return orient('La página no muestra el precio para la fecha de salida pedida.')
    if (stay?.people && stay.people > 1 && !showsPeople(haystack, stay.people)) return orient(`La página no muestra el precio para ${stay.people} personas.`)
  }
  return { status: 'verificado', reason: (seen.via === 'navegador' ? 'Visto en el navegador' : 'Visto en la página') + ' con el importe' +
    (offer.kind === 'product' ? '.' : ', las fechas y las personas pedidas.') }
}

export const MAX_EVIDENCE_PAGES = 40
export const MAX_EVIDENCE_TEXT = 200_000
/** Anota una consulta. Conserva el texto de las últimas 40 páginas (200K caracteres cada una) como prueba de precio. */
export function remember(visited: Map<string, Seen> | undefined, key: string, seen: Seen) {
  if (!visited) return
  visited.delete(key)
  visited.set(key, seen.text ? { ...seen, text: seen.text.slice(0, MAX_EVIDENCE_TEXT) } : seen)
  const withText = [...visited.entries()].filter(([, value]) => value.text)
  for (const [old, value] of withText.slice(0, Math.max(0, withText.length - MAX_EVIDENCE_PAGES))) visited.set(old, { ...value, text: undefined })
}
