import { z } from 'zod'

/**
 * P11 · Normalizador de precios (U-N1). Lleva un precio publicado a total, por noche, por persona y por persona y noche,
 * con impuestos y tasa turística, en euros y redondeado al céntimo. Nunca inventa: lo que no consta queda anotado y el
 * precio se marca incompleto, con el importe conocido como cota inferior.
 */
export const priceBasis = z.enum(['total', 'night', 'room_night', 'person', 'person_night'])
export const priceInput = z.strictObject({
  amount: z.number().nonnegative().max(10_000_000),
  currency: z.string().trim().regex(/^[A-Za-z]{3}$/).default('EUR'),
  /** A qué se refiere el importe publicado: estancia completa, noche (todas las personas), habitación y noche, persona (estancia) o persona y noche. */
  basis: priceBasis,
  /** true: impuestos incluidos; false: aparte (indica taxRate si consta); sin valor: no consta. */
  taxIncluded: z.boolean().optional(),
  taxRate: z.number().min(0).max(1).optional(),
  /** Tasa turística por persona y noche que se paga aparte. */
  cityTax: z.number().min(0).max(1000).optional(),
})
export type PriceInput = z.infer<typeof priceInput>
export type Stay = { nights: number; people: number; rooms?: number }
export type NormalizedPrice = {
  currency: 'EUR'
  totalCents: number; nightCents: number; personCents: number; personNightCents: number
  /** false si falta algún dato (impuestos que no constan, moneda sin cambio): los importes son una cota inferior. */
  complete: boolean
  /** false si la moneda no se pudo pasar a euros: los importes no son comparables. */
  inEuros: boolean
  notes: string[]
}

export const cents = (value: number) => Math.round((value + Number.EPSILON) * 100)
export const euros = (value: number) => (value / 100).toLocaleString('es-ES', { minimumFractionDigits: value % 100 ? 2 : 0, maximumFractionDigits: 2 }) + ' €'

export function normalizePrice(price: PriceInput, stay: Stay, rates: Record<string, number> = {}): NormalizedPrice {
  if (!(stay.nights >= 1) || !(stay.people >= 1)) throw new Error('La estancia necesita al menos una noche y una persona.')
  const notes: string[] = []
  let complete = true
  let inEuros = true
  let amount = price.amount
  const currency = price.currency.toUpperCase()
  if (currency !== 'EUR') {
    const rate = rates[currency]
    if (rate && rate > 0) { amount *= rate; notes.push(`Convertido de ${currency} a euros a ${rate}.`) }
    else { complete = false; inEuros = false; notes.push(`Precio en ${currency} sin tipo de cambio: no se puede comparar en euros.`) }
  }
  const rooms = stay.rooms ?? 1
  if (price.basis === 'room_night' && stay.rooms === undefined) notes.push('Supuesto: una habitación para todo el grupo.')
  const total = {
    total: amount, night: amount * stay.nights, room_night: amount * rooms * stay.nights,
    person: amount * stay.people, person_night: amount * stay.people * stay.nights,
  }[price.basis]
  let withTax = total
  if (price.taxIncluded === false) {
    if (price.taxRate !== undefined) { withTax = total * (1 + price.taxRate); notes.push(`Impuestos aparte (${Math.round(price.taxRate * 1000) / 10} %) sumados.`) }
    else { complete = false; notes.push('Impuestos aparte sin importe conocido.') }
  } else if (price.taxIncluded === undefined) { complete = false; notes.push('No consta si incluye impuestos.') }
  if (price.cityTax) { withTax += price.cityTax * stay.people * stay.nights; notes.push(`Tasa turística sumada (${euros(cents(price.cityTax))} por persona y noche).`) }
  const totalCents = cents(withTax)
  return {
    currency: 'EUR', totalCents, complete, inEuros, notes,
    nightCents: Math.round(totalCents / stay.nights),
    personCents: Math.round(totalCents / stay.people),
    personNightCents: Math.round(totalCents / (stay.nights * stay.people)),
  }
}

/** Noches entre dos fechas ISO (AAAA-MM-DD), sin depender de la zona horaria. */
export function nightsBetween(checkIn: string, checkOut: string) {
  const day = (value: string) => Date.UTC(+value.slice(0, 4), +value.slice(5, 7) - 1, +value.slice(8, 10)) / 86_400_000
  return day(checkOut) - day(checkIn)
}
