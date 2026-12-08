/**
 * P11 · Datos estructurados de una página (JSON-LD de schema.org): alojamientos, vuelos y productos.
 * `web_fetch` quita los <script> al pasar a Markdown, y con ellos estos datos, que suelen traer el nombre, la dirección
 * y el precio exactos. Se devuelven como candidatos incompletos: el agente los completa con la página
 * (a qué se refiere el precio, impuestos, fechas) antes de comprobarlos con `offers_check`.
 */
export type Candidate = {
  kind: 'lodging' | 'flight' | 'product'
  name: string
  url?: string
  zone?: string
  address?: string
  price?: { amount: number; currency: string }
  priceRange?: string
  rating?: number
  inStock?: boolean
  from?: string
  to?: string
  depart?: string
  arrive?: string
}

const lodgingTypes = /^(Hotel|LodgingBusiness|Hostel|Motel|Resort|BedAndBreakfast|Campground|VacationRental|Apartment|GuestHouse|HotelRoom|Suite|Accommodation)$/
const maxCandidates = 20

function types(node: Record<string, unknown>): string[] {
  const value = node['@type']
  return (Array.isArray(value) ? value : [value]).filter((t): t is string => typeof t === 'string').map(t => t.replace(/^https?:\/\/schema\.org\//, ''))
}
const str = (value: unknown, max = 200) => typeof value === 'string' && value.trim() ? value.replace(/\s+/g, ' ').trim().slice(0, max) : undefined
/** Importe publicado: admite 84, "84.00", "1.299,00", "1,299.00" y "8,6". */
export function amountOf(value: unknown) {
  if (typeof value === 'number') return Number.isFinite(value) && value >= 0 ? value : undefined
  if (typeof value !== 'string') return
  let text = value.replace(/[^\d.,]/g, '')
  const comma = text.lastIndexOf(','), dot = text.lastIndexOf('.')
  if (comma >= 0 && dot >= 0) text = comma > dot ? text.replace(/\./g, '').replace(',', '.') : text.replace(/,/g, '')
  else if (comma >= 0) text = /,\d{1,2}$/.test(text) && text.split(',').length === 2 ? text.replace(',', '.') : text.replace(/,/g, '')
  else if (/^\d{1,3}(\.\d{3}){2,}$/.test(text)) text = text.replace(/\./g, '')
  const n = text ? Number(text) : NaN
  return Number.isFinite(n) && n >= 0 ? n : undefined
}
const num = amountOf
const obj = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
const first = (value: unknown) => Array.isArray(value) ? value[0] : value

function price(node: Record<string, unknown>) {
  const offers = first(node.offers) ?? first(node.makesOffer)
  const offer = obj(offers)
  if (!offer) return {}
  const spec = obj(first(offer.priceSpecification))
  const amount = num(offer.price ?? offer.lowPrice ?? spec?.price ?? spec?.minPrice)
  const currency = str(offer.priceCurrency ?? spec?.priceCurrency, 3)?.toUpperCase()
  const availability = str(offer.availability)
  return {
    ...(amount !== undefined ? { price: { amount, currency: currency ?? 'EUR' } } : {}),
    ...(availability ? { inStock: /InStock|LimitedAvailability|OnlineOnly|PreOrder/i.test(availability) } : {}),
  }
}

function place(value: unknown) {
  const address = obj(first(value))
  if (!address) return { address: str(value) }
  const parts = [address.streetAddress, address.postalCode, address.addressLocality].map(p => str(p)).filter(Boolean)
  return { address: parts.join(', ') || undefined, zone: str(address.addressLocality) }
}

function candidate(node: Record<string, unknown>, base: URL): Candidate | undefined {
  const kind = types(node)
  const name = str(node.name)
  const link = str(node.url, 2048)
  let url: string | undefined
  try { url = link ? new URL(link, base).href : undefined } catch { url = undefined }
  if (url && !url.startsWith('https://')) url = undefined
  const rating = num(obj(node.aggregateRating)?.ratingValue)
  if (kind.some(t => lodgingTypes.test(t)) && name) {
    return { kind: 'lodging', name, ...(url ? { url } : {}), ...place(node.address), ...price(node),
      ...(str(node.priceRange, 60) ? { priceRange: str(node.priceRange, 60) } : {}), ...(rating !== undefined ? { rating } : {}) }
  }
  if (kind.includes('Product') && name) {
    return { kind: 'product', name, ...(url ? { url } : {}), ...price(node), ...(rating !== undefined ? { rating } : {}) }
  }
  if (kind.includes('Flight')) {
    const airport = (value: unknown) => str(obj(value)?.iataCode, 3) ?? str(obj(value)?.name)
    const flightName = name ?? str(node.flightNumber, 20)
    if (!flightName) return
    return { kind: 'flight', name: flightName, ...(url ? { url } : {}), ...price(node),
      from: airport(node.departureAirport), to: airport(node.arrivalAirport), depart: str(node.departureTime, 40), arrive: str(node.arrivalTime, 40) }
  }
}

/** Candidatos de todos los bloques JSON-LD de la página (incluidos @graph, listas e ItemList). */
export function structuredOffers(html: string, pageUrl: string): Candidate[] {
  let base: URL
  try { base = new URL(pageUrl) } catch { return [] }
  const found: Candidate[] = []
  const seen = new Set<string>()
  const visit = (value: unknown, depth: number) => {
    if (depth > 6 || found.length >= maxCandidates) return
    if (Array.isArray(value)) { for (const item of value.slice(0, 200)) visit(item, depth + 1); return }
    const node = obj(value)
    if (!node) return
    const item = candidate(node, base)
    if (item) {
      const key = item.kind + '|' + item.name + '|' + (item.url ?? '')
      if (!seen.has(key)) { seen.add(key); found.push(item) }
      return
    }
    for (const key of ['@graph', 'itemListElement', 'item', 'mainEntity', 'containsPlace', 'subjectOf'] as const) if (key in node) visit(node[key], depth + 1)
  }
  for (const match of html.matchAll(/<script\b[^>]*type=["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    try { visit(JSON.parse(match[1].trim()), 0) } catch { /* bloque JSON-LD roto: se ignora */ }
  }
  return found
}
