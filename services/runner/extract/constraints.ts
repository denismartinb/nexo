import { z } from 'zod'
import { priceEvidence, type PriceEvidence, type Seen } from './evidence.ts'
import { euros, nightsBetween, normalizePrice, priceInput, type NormalizedPrice } from './price.ts'

/**
 * P11 · Ofertas (alojamiento, vuelo, producto) y matriz restricción a restricción.
 * Cada celda es «cumple», «no cumple» o «no se sabe», con el dato que la decide, el enlace y la hora de consulta.
 * Una oferta solo se recomienda si cumple todas; lo que falta nunca se da por bueno.
 */
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
const label = z.string().trim().min(1).max(200)
const common = {
  name: label,
  url: z.url({ protocol: /^https$/ }).max(2048),
  price: priceInput.optional(),
  /** Otros datos comparables (valoración, garantía, desayuno…). */
  attributes: z.record(z.string().regex(/^[a-z][a-z_]{0,30}$/), z.union([z.string().max(200), z.number(), z.boolean()])).optional(),
}
export const lodgingOffer = z.strictObject({ ...common, kind: z.literal('lodging'),
  zone: label.optional(), address: label.optional(), distanceKm: z.number().min(0).max(1000).optional(),
  capacity: z.number().int().min(1).max(100).optional(), rooms: z.number().int().min(1).max(20).optional(),
  availability: z.strictObject({ checkIn: isoDate, checkOut: isoDate, available: z.boolean() }).optional() })
export const flightOffer = z.strictObject({ ...common, kind: z.literal('flight'),
  from: label.optional(), to: label.optional(), depart: z.string().max(40).optional(), arrive: z.string().max(40).optional(),
  stops: z.number().int().min(0).max(5).optional(), durationMinutes: z.number().int().min(1).max(5000).optional(),
  seats: z.number().int().min(0).max(1000).optional() })
export const productOffer = z.strictObject({ ...common, kind: z.literal('product'),
  brand: label.optional(), store: label.optional(), inStock: z.boolean().optional() })
export const offer = z.discriminatedUnion('kind', [lodgingOffer, flightOffer, productOffer])
export type Offer = z.infer<typeof offer>

export const constraint = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('max_price'), per: z.enum(['total', 'night', 'person', 'person_night']), amount: z.number().positive() }),
  z.strictObject({ kind: z.literal('people'), min: z.number().int().min(1).max(100) }),
  z.strictObject({ kind: z.literal('dates'), checkIn: isoDate, checkOut: isoDate }),
  z.strictObject({ kind: z.literal('zone'), area: label, maxDistanceKm: z.number().positive().max(1000).optional() }),
  z.strictObject({ kind: z.literal('max_stops'), max: z.number().int().min(0).max(5) }),
  z.strictObject({ kind: z.literal('in_stock') }),
  z.strictObject({ kind: z.literal('attribute'), field: z.string().regex(/^[a-z][a-z_]{0,30}$/), op: z.enum(['=', '<=', '>=']),
    value: z.union([z.string().max(200), z.number(), z.boolean()]), label: label.optional() }),
])
export type Constraint = z.infer<typeof constraint>
export type Verdict = 'cumple' | 'no cumple' | 'no se sabe'
export type Cell = { constraint: string; verdict: Verdict; detail: string }
export type Source = { url: string; checkedAt?: string; via: 'página' | 'búsqueda' | 'navegador' | 'sin consultar' }
export type Row = { name: string; url: string; source: Source; price?: NormalizedPrice; evidence?: PriceEvidence; cells: Cell[]; verdict: Verdict }
export type Stay = { checkIn?: string; checkOut?: string; people: number; rooms?: number; nights?: number }

const fold = (value: string) => value.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase()
const longDate = (value: string) => new Date(value + 'T12:00:00Z').toLocaleDateString('es-ES', { day: 'numeric', month: 'long', timeZone: 'UTC' })
const perLabel = { total: 'en total', night: 'por noche', person: 'por persona', person_night: 'por persona y noche' } as const

export function describe(item: Constraint): string {
  switch (item.kind) {
    case 'max_price': return `Máx. ${euros(Math.round(item.amount * 100))} ${perLabel[item.per]}`
    case 'people': return `Para ${item.min} ${item.min === 1 ? 'persona' : 'personas'}`
    case 'dates': return `Del ${longDate(item.checkIn)} al ${longDate(item.checkOut)}`
    case 'zone': return item.maxDistanceKm ? `${item.area} (≤ ${item.maxDistanceKm} km)` : item.area
    case 'max_stops': return item.max ? `Máx. ${item.max} escalas` : 'Directo'
    case 'in_stock': return 'Disponible'
    case 'attribute': return item.label ?? `${item.field} ${item.op} ${item.value}`
  }
}

function cell(item: Constraint, entry: Offer, price: NormalizedPrice | undefined): Cell {
  const at = describe(item)
  const unknown = (detail: string): Cell => ({ constraint: at, verdict: 'no se sabe', detail })
  const yes = (detail: string): Cell => ({ constraint: at, verdict: 'cumple', detail })
  const no = (detail: string): Cell => ({ constraint: at, verdict: 'no cumple', detail })
  switch (item.kind) {
    case 'max_price': {
      if (!price) return unknown('Sin precio en la fuente.')
      if (!price.inEuros) return unknown(price.notes.join(' '))
      const value = { total: price.totalCents, night: price.nightCents, person: price.personCents, person_night: price.personNightCents }[item.per]
      const limit = Math.round(item.amount * 100)
      const shown = `${euros(value)} ${perLabel[item.per]}`
      if (value > limit) return no(shown + (price.complete ? '' : ' sin contar lo que falta'))
      return price.complete ? yes(shown) : unknown(shown + ' sin contar lo que falta: ' + price.notes.filter(n => /sin|No consta/.test(n)).join(' '))
    }
    case 'people': {
      if (entry.kind === 'flight') return entry.seats === undefined ? unknown('No consta cuántas plazas quedan.')
        : entry.seats >= item.min ? yes(entry.seats + ' plazas') : no('Quedan ' + entry.seats)
      if (entry.kind !== 'lodging' || entry.capacity === undefined) return unknown('No consta la capacidad.')
      return entry.capacity >= item.min ? yes('Hasta ' + entry.capacity) : no('Máximo ' + entry.capacity)
    }
    case 'dates': {
      if (entry.kind !== 'lodging' || !entry.availability) return unknown('No consta disponibilidad para esas fechas.')
      const { checkIn, checkOut, available } = entry.availability
      if (checkIn !== item.checkIn || checkOut !== item.checkOut) return unknown(`Consultado para otras fechas (${checkIn} a ${checkOut}).`)
      return available ? yes('Disponible') : no('Sin disponibilidad')
    }
    case 'zone': {
      if (entry.kind !== 'lodging') return unknown('No aplica.')
      if (entry.distanceKm !== undefined && item.maxDistanceKm !== undefined)
        return entry.distanceKm <= item.maxDistanceKm ? yes(entry.distanceKm + ' km') : no(entry.distanceKm + ' km')
      const place = [entry.zone, entry.address].filter(Boolean).join(' · ')
      if (place && fold(place).includes(fold(item.area))) return yes(place)
      return unknown(place ? `«${place}»: no se puede confirmar «${item.area}».` : 'No consta la ubicación.')
    }
    case 'max_stops': {
      if (entry.kind !== 'flight' || entry.stops === undefined) return unknown('No constan las escalas.')
      return entry.stops <= item.max ? yes(entry.stops ? entry.stops + ' escalas' : 'Directo') : no(entry.stops + ' escalas')
    }
    case 'in_stock': {
      if (entry.kind !== 'product' || entry.inStock === undefined) return unknown('No consta el stock.')
      return entry.inStock ? yes('En stock') : no('Agotado')
    }
    case 'attribute': {
      const value = entry.attributes?.[item.field]
      if (value === undefined) return unknown('No consta.')
      const ok = item.op === '=' ? (typeof value === 'string' && typeof item.value === 'string' ? fold(value) === fold(item.value) : value === item.value)
        : typeof value === 'number' && typeof item.value === 'number' && (item.op === '<=' ? value <= item.value : value >= item.value)
      if (item.op !== '=' && typeof value !== 'number') return unknown(`«${value}» no es comparable.`)
      return ok ? yes(String(value)) : no(String(value))
    }
  }
}

export function normalizeUrl(value: string) {
  try { const url = new URL(value); url.hash = ''; return url.href.replace(/\/$/, '') } catch { return value }
}

/** Matriz completa. `visited` = URL normalizada → hora y vía de consulta en esta misión (web_fetch o web_search). */
export function evaluate(offers: Offer[], constraints: Constraint[], stay: Stay | undefined,
  visited: Map<string, Seen> = new Map(), rates?: Record<string, number>, now = Date.now()): Row[] {
  const nights = stay?.nights ?? (stay?.checkIn && stay.checkOut ? nightsBetween(stay.checkIn, stay.checkOut) : 1)
  return offers.map(entry => {
    const seen = visited.get(normalizeUrl(entry.url))
    const source: Source = seen ? { url: entry.url, checkedAt: new Date(seen.at).toISOString(), via: seen.via } : { url: entry.url, via: 'sin consultar' }
    const price = entry.price && stay ? normalizePrice(entry.price, { nights, people: stay.people, rooms: stay.rooms ?? (entry.kind === 'lodging' ? entry.rooms : undefined) }, rates) : undefined
    // Sin fuente consultada en esta misión, nada puede «cumplir»: es un dato no comprobado.
    const cells = constraints.map(item => {
      const result = cell(item, entry, price)
      return !seen && result.verdict === 'cumple' ? { ...result, verdict: 'no se sabe' as const, detail: result.detail + ' (fuente no consultada en esta misión)' } : result
    })
    const verdict: Verdict = cells.some(c => c.verdict === 'no cumple') ? 'no cumple' : cells.every(c => c.verdict === 'cumple') ? 'cumple' : 'no se sabe'
    // P12: verificado solo si la fuente consultada muestra importe, fechas y personas; si no, orientativo.
    const evidence = entry.price ? priceEvidence(entry, stay, seen, now) : undefined
    return { name: entry.name, url: entry.url, source, ...(price ? { price } : {}), ...(evidence ? { evidence } : {}), cells, verdict }
  })
}

/** Tabla para la ficha: una fila por oferta, una columna por restricción, con el enlace y la hora de consulta. */
export function matrixTable(rows: Row[], constraints: Constraint[]) {
  const time = (iso?: string) => iso ? new Date(iso).toLocaleString('es-ES', { timeZone: 'Europe/Madrid', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'sin consultar'
  const sorted = [...rows].sort((a, b) => order(a.verdict) - order(b.verdict) || (a.price?.totalCents ?? Infinity) - (b.price?.totalCents ?? Infinity))
  return {
    type: 'table' as const,
    columns: ['Opción', ...constraints.map(describe).slice(0, 9), 'Total', 'Fuente'].map(c => c.slice(0, 240)),
    rows: sorted.slice(0, 40).map(row => [row.name, ...row.cells.slice(0, 9).map(c => c.verdict === 'cumple' ? '✓ ' + c.detail : c.verdict === 'no cumple' ? '✗ ' + c.detail : '? ' + c.detail),
      row.price ? euros(row.price.totalCents) + (row.price.complete ? '' : ' (incompleto)') + (row.evidence?.status === 'verificado' ? ' · verificado' : ' · orientativo') : '—', `${row.url} · ${time(row.source.checkedAt)}`].map(c => c.slice(0, 240))),
    ...(sorted[0]?.verdict === 'cumple' ? { highlightRow: 0 } : {}),
  }
}
const order = (verdict: Verdict) => verdict === 'cumple' ? 0 : verdict === 'no se sabe' ? 1 : 2
