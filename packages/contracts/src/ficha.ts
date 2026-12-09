import { z } from 'zod'
import type { MissionTemplate } from './mission-display.js'

const label = z.string().trim().min(1).max(240)
const amount = z.number().int().nonnegative().max(100_000_000)
const rows = {
  trip: [['flights', 'Vuelos'], ['hotel', 'Hotel'], ['itinerary', 'Itinerario'], ['dinner', 'Cena'], ['docs', 'Documentación']],
  purchase: [['criteria', 'Lo que importa'], ['options', 'Candidatos'], ['reviews', 'Opiniones']],
  paperwork: [['found', 'Encontradas'], ['sheet', 'Hoja'], ['accountant', 'Para tu gestor']],
  event: [['venue', 'Sitio'], ['guests', 'Invitados'], ['invitation', 'Invitación'], ['gift', 'Regalo']],
  report: [['sources', 'Fuentes'], ['findings', 'Hallazgos'], ['draft', 'Borrador']],
} as const satisfies Record<MissionTemplate, readonly (readonly [string, string])[]>

export const fichaTitles: Record<MissionTemplate, string> = {
  trip: 'Ficha del viaje', purchase: 'Ficha de compra', paperwork: 'Ficha del trámite',
  event: 'Ficha del evento', report: 'Ficha del informe',
}

export const fichaBody = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('skeleton'), phrase: label }),
  z.strictObject({ type: z.literal('text'), text: z.string().trim().min(1).max(5000) }),
  z.strictObject({ type: z.literal('options'), items: z.array(z.strictObject({
    label, value: label, note: label.optional(), recommended: z.boolean().optional(), cents: amount.optional(),
  })).min(1).max(20), footnote: label.optional() }),
  z.strictObject({ type: z.literal('chips'), items: z.array(z.strictObject({ label, on: z.boolean() })).min(1).max(16)
    .refine(items => new Set(items.map(item => item.label)).size === items.length) }),
  z.strictObject({ type: z.literal('table'), columns: z.array(label).min(1).max(12),
    rows: z.array(z.array(label).max(12)).max(40), highlightRow: z.number().int().nonnegative().optional() }),
  z.strictObject({ type: z.literal('media'), imageUrl: z.url({ protocol: /^https$/ }).max(2048).optional(), caption: label }),
  z.strictObject({ type: z.literal('artifact'), artifactId: z.string().regex(/^[\w-]{1,128}$/) }),
]).refine(body => body.type !== 'table' || body.rows.every(row => row.length === body.columns.length) &&
  (body.highlightRow === undefined || body.highlightRow < body.rows.length))

/** P10: un supuesto con el que se trabaja (fechas, habitaciones, impuestos, desayuno…). Se ve en la ficha y se puede cambiar. */
export const fichaAssumption = z.strictObject({ key: z.string().regex(/^[a-z][a-z_]{0,24}$/), label: z.string().trim().min(1).max(40),
  value: z.string().trim().min(1).max(160) })
export type FichaAssumption = z.infer<typeof fichaAssumption>
export const fichaProposal = z.strictObject({ template: z.enum(Object.keys(rows) as MissionTemplate[]), title: label, facts: z.array(label).max(6),
  assumptions: z.array(fichaAssumption).max(8).refine(items => new Set(items.map(item => item.key)).size === items.length).optional(),
  capCents: amount.positive().optional(), counter: z.strictObject({ done: amount, total: amount.positive(), unit: label })
    .refine(value => value.done <= value.total).optional(),
  /** Prueba en dev19 (9-dic): solo las partes que pide el encargo (un hotel no lleva Vuelos ni Cena). Sin indicar, todas. */
  parts: z.array(z.string().regex(/^[a-z][a-z_]{0,24}$/)).min(1).max(8).optional() })
  .refine(value => !value.parts || value.parts.every(key => rows[value.template].some(([row]) => row === key)),
    { message: 'Sección que no existe en esta plantilla.', path: ['parts'] })
export const fichaSectionUpdate = z.strictObject({ key: z.string().regex(/^[a-z][a-z_]{0,24}$/), meta: label.optional(),
  state: z.enum(['todo', 'working', 'done', 'skipped', 'failed']).optional(), body: fichaBody })
export type FichaSection = z.infer<typeof fichaSectionUpdate> & { title: string; attentionId?: string }
export type Ficha = z.infer<typeof fichaProposal> & { status: 'proposed' | 'running'; sections: FichaSection[] }

/** Claves de las partes de cada plantilla, para validar `parts` en la herramienta. */
export function fichaParts(template: MissionTemplate) { return rows[template].map(([key, title]) => ({ key, title })) }

export function newFicha(input: z.infer<typeof fichaProposal>): Ficha {
  const wanted = input.parts?.length ? rows[input.template].filter(([key]) => input.parts!.includes(key)) : rows[input.template]
  return { ...input, status: 'proposed', sections: wanted.map(([key, title]) =>
    ({ key, title, state: 'todo', body: { type: 'skeleton', phrase: 'Pendiente de empezar' } })) }
}

export function updateFicha(ficha: Ficha, entry: z.infer<typeof fichaSectionUpdate>): Ficha {
  return { ...ficha, sections: ficha.sections.map(row => row.key !== entry.key ? row : {
    ...row, ...entry, state: entry.state ?? 'working',
  }) }
}

/** P10: cambia o añade un supuesto (máximo 8, uno por clave). */
export function setAssumption(ficha: Ficha, item: FichaAssumption): Ficha {
  const current = ficha.assumptions ?? []
  const exists = current.some(row => row.key === item.key)
  if (!exists && current.length >= 8) return ficha
  return { ...ficha, assumptions: exists ? current.map(row => row.key === item.key ? item : row) : [...current, item] }
}

/** P10: supuestos por defecto de un viaje. Se dicen en la ficha y la persona los cambia con una frase. */
export function defaultTripAssumptions(dates?: string): FichaAssumption[] {
  return [
    ...(dates ? [{ key: 'dates', label: 'Fechas', value: dates }] : []),
    { key: 'rooms', label: 'Habitaciones', value: 'Las mínimas para todos; si no cabéis en una, varias, y lo digo' },
    { key: 'taxes', label: 'Precio', value: 'Final, con impuestos y tasa turística incluidos' },
    { key: 'breakfast', label: 'Desayuno', value: 'No incluido salvo que lo pidas' },
  ]
}
