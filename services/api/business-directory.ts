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
    const source = result.sources.find(item => item.citedText?.some(text =>
      text.match(emailPattern)?.some(evidence => evidence.toLowerCase() === email.toLowerCase()) &&
      key(text).includes(key(name))))
    if (!source) return []
    const href = new URL(source.url)
    if (href.protocol !== 'https:' || href.username || href.password || href.hostname === 'vertexaisearch.cloud.google.com') return []
    return [{ name, email, url: href.href.replaceAll('(', '%28').replaceAll(')', '%29') }]
  })
}

export async function researchBusinessDirectory(searcher: WebSearcher, goal: string, signal: AbortSignal) {
  const count = wantedCount(goal)
  const task = goal.slice(0, 240)
  const unique = new Map<string, ReturnType<typeof contacts>[number]>()
  const usedEmails = new Set<string>()
  const budget = AbortSignal.any([signal, AbortSignal.timeout(150_000)])
  let searches = 0
  for (const round of angles) {
    for (let start = 0; start < round.length && unique.size < count && !budget.aborted; start += 3) {
      const excluded = [...unique.values()].slice(-4).map(item => item.name.slice(0, 18)).join(', ')
      const results = await Promise.allSettled(round.slice(start, start + 3).map(angle => searcher.search(
        `Busca hasta 8 contactos NUEVOS para: ${task}\nÁmbito: ${angle}. Un comercio por línea: nombre | correo exacto. Cita (grounding) la página pública que acredita nombre y correo en esa misma línea. Sin cabecera ni candidatos sin correo. ${excluded ? 'Excluye ' + excluded + '.' : ''}`, budget)))
      signal.throwIfAborted()
      for (const result of results) {
        if (result.status !== 'fulfilled') continue
        searches++
        for (const contact of contacts(result.value)) {
          const name = key(contact.name), email = contact.email.toLowerCase()
          if (!name || unique.has(name) || usedEmails.has(email)) continue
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
      ...items.map(({ name, email, url }, i) => `${i + 1}. **${name}** — \`${email}\` — [Fuente](${url})`),
      ...(items.length < count ? ['', reason] : []),
      '', 'No he contactado con ningún comercio.'].join('\n'),
  }
}
