import { pageTag, publicPageMarkup, readBusinessPage, type BusinessPageReader } from './business-page.ts'
import type { WebSearcher, WebSearchResult } from './web-search.ts'

const angles = [
  ['centro y casco histórico', 'barrios del norte', 'barrios del sur', 'barrios del este', 'barrios del oeste', 'ejes comerciales'],
  ['directorio municipal de comercios', 'asociaciones de comerciantes', 'directorios de comercios locales', 'ferias y guías sectoriales', 'mapas de comercio de proximidad', 'guías de tiendas independientes'],
  ['páginas oficiales de tiendas especializadas', 'páginas oficiales de tiendas pequeñas', 'webs de marcas con tienda física', 'webs locales de producto artesanal o vintage', 'directorios empresariales con página de contacto', 'nombres y webs no usados en búsquedas anteriores'],
]
const emailPattern = /[\w.!#$%&'*+/=?^_\x60{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+/gi
const key = (text: string) => text.toLowerCase().normalize('NFD').replace(/\p{M}|[^\p{L}\p{N}]/gu, '')
const cleanText = (text: string) => text.replace(/[\[\]<>|*`]/g, '').trim()
const wantedCount = (goal: string) => Math.max(1, Math.min(100,
  Number(/\b(\d{1,3})\s+(?:comercios?|tiendas?|negocios?|empresas?|establecimientos?)\b/i.exec(goal)?.[1] ?? 30)))

function contacts(result: WebSearchResult) {
  return result.summary.split('\n').flatMap(line => {
    const [label, address] = line.replace(/^\s*(?:[-*]|\d+[.)])\s+/, '').split(/\t|\s*\|\s*/).map(cleanText)
    const name = label && cleanText(label)
    const email = address?.match(emailPattern)?.[0]
    if (!name || name.length > 120 || !email || address !== email) return []
    return result.sources.filter(item => item.citedText?.some(text =>
      text.match(emailPattern)?.some(evidence => evidence.toLowerCase() === email.toLowerCase()) &&
      key(text).includes(key(name)))).flatMap(source => {
      const href = new URL(source.url)
      if (href.protocol !== 'https:' || href.username || href.password || href.hostname === 'vertexaisearch.cloud.google.com') return []
      return [{ name, email, url: href.href }]
    })
  }).slice(0, 16)
}

function emailMatch(body: string, email: string) {
  const markup = publicPageMarkup(body)
  if (markup.replace(pageTag(), ' ').match(emailPattern)?.some(value => value.toLowerCase() === email)) return 'literal'
  const encodings: string[] = []
  for (const [tag] of markup.matchAll(pageTag())) {
    const anchor = /^<a\b/i.test(tag)
    for (const [, key, quoted, single, bare] of tag.matchAll(/\s+([^\s=<>]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>\x60]+))/g)) {
      const value = quoted ?? single ?? bare
      const attribute = key.toLowerCase()
      if (attribute === 'data-cfemail') encodings.push(value)
      if (!anchor || attribute !== 'href') continue
      if (/^mailto:/i.test(value) && value.slice(7).split('?')[0].toLowerCase() === email) return 'literal'
      const protectedEmail = /^\/cdn-cgi\/l\/email-protection#([a-f0-9]+)$/i.exec(value)?.[1]
      if (protectedEmail) encodings.push(protectedEmail)
    }
  }
  for (const hex of encodings) {
    if (!/^(?:[a-f0-9]{2}){2,}$/i.test(hex)) continue
    const bytes = Buffer.from(hex, 'hex')
    if (Buffer.from(bytes.subarray(1).map(byte => byte ^ bytes[0])).toString('utf8').toLowerCase() === email.toLowerCase()) return 'Cloudflare'
  }
}

export async function researchBusinessDirectory(searcher: WebSearcher, goal: string, signal: AbortSignal, readPage = readBusinessPage) {
  const count = wantedCount(goal)
  const task = goal.slice(0, 240)
  const unique = new Map<string, ReturnType<typeof contacts>[number] & { status: number; match: string }>()
  const usedEmails = new Set<string>()
  const budget = AbortSignal.any([signal, AbortSignal.timeout(150_000)])
  const pages = new Map<string, ReturnType<BusinessPageReader>>()
  let searches = 0
  for (const round of angles) {
    for (let start = 0; start < round.length && unique.size < count && !budget.aborted; start += 3) {
      const excluded = [...unique.values()].slice(-4).map(item => item.name.slice(0, 18)).join(', ')
      const results = await Promise.allSettled(round.slice(start, start + 3).map(angle => searcher.search(
        `Busca hasta 8 contactos NUEVOS para: ${task}\nÁmbito: ${angle}. Un comercio por línea: nombre | correo exacto. Cita (grounding) la página pública que acredita nombre y correo en esa misma línea. Sin cabecera ni candidatos sin correo. ${excluded ? 'Excluye ' + excluded + '.' : ''}`, budget)))
      signal.throwIfAborted()
      const candidates = results.flatMap(result => {
        if (result.status !== 'fulfilled') return []
        searches++
        return contacts(result.value)
      })
      for (let offset = 0; offset < candidates.length && unique.size < count && !budget.aborted; offset += 12) {
        const checked = await Promise.all(candidates.slice(offset, offset + 12).map(async contact => {
          const name = key(contact.name), email = contact.email.toLowerCase()
          if (!name || unique.has(name) || usedEmails.has(email)) return
          let page = pages.get(contact.url)
          if (!page) {
            page = readPage(contact.url, budget)
            pages.set(contact.url, page)
          }
          const result = await page.catch(() => undefined)
          if (result && result.status >= 200 && result.status < 300 && result.status !== 202) {
            const match = emailMatch(result.body, email)
            if (match) return { ...contact, url: result.url.replaceAll('(', '%28').replaceAll(')', '%29'), status: result.status, match }
          }
        }))
        signal.throwIfAborted()
        for (const contact of checked) {
          if (!contact || unique.size >= count) continue
          const name = key(contact.name), email = contact.email.toLowerCase()
          if (unique.has(name) || usedEmails.has(email)) continue
          unique.set(name, contact)
          usedEmails.add(email)
        }
      }
    }
    if (unique.size >= count || budget.aborted) break
  }
  const items = [...unique.values()].slice(0, count)
  const reason = searches === 0 ? 'Las búsquedas no devolvieron fuentes públicas utilizables.' :
    'Tras consultar la web, directorios y páginas comerciales, no encontré más contactos distintos con correo publicado y fuente verificable dentro del presupuesto de búsqueda.'
  return {
    searches,
    text: [`Encontré **${items.length} de ${count}** comercios con correo empresarial publicado y fuente.`,
      ...items.map(({ name, email, url, status, match }, i) => `${i + 1}. **${name}** — \`${email}\` — [Fuente](${url}) · HTTP ${status} · Coincidencia ${match}`),
      ...(items.length < count ? ['', reason] : []),
      '', 'No he contactado con ningún comercio.'].join('\n'),
  }
}
