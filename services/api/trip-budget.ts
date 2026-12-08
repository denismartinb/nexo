import { z } from 'zod'
import { ModelFormatError, parseModelJson } from './model.ts'
import { replaceEuroAmounts } from './rate-comparison.ts'

const amountPattern = String.raw`(?:\d{1,3}(?:[. \u00a0\u202f]\d{3})+|\d{1,8})(?:,\d{1,2})?`
const euro = z.string().regex(new RegExp('^(?:' + amountPattern + '|\\d{1,8}\\.\\d{1,2})$'))
const line = (max: number) => z.string().trim().min(1).max(max)
const budgetSchema = z.object({
  itinerary: line(12000),
  scenarios: z.array(z.object({
    name: line(120), complete: z.boolean(),
    items: z.array(z.object({
      name: line(130), min: euro.nullable(), max: euro.nullable(),
      evidence: line(450), estimated: z.boolean(),
    })).min(1).max(16),
  })).min(1).max(4),
})

export const tripBudgetPrompt = 'Devuelve solo JSON {itinerary,scenarios}. itinerary es texto Markdown con el itinerario, explicaciones y fuentes, sin precios, subtotales ni totales. ' +
  'scenarios es una lista de hasta cuatro opciones coherentes, con la más barata encontrada primero. Cada opción contiene {name,complete,items}, con las partidas necesarias una vez cada una. ' +
  'Cada partida contiene {name,min,max,evidence,estimated}. min y max son euros para todo el grupo y el viaje, en cadenas como "7,68", sin símbolo monetario; si es un importe fijo, repítelo en ambos campos. Si se desconoce un extremo, usa null. ' +
  'evidence indica la fuente, supuestos o el dato pendiente, sin repetir importes. estimated es true si el importe no está comprobado para las fechas y condiciones pedidas. ' +
  'complete es false si falta algún coste imprescindible. Incluye la alternativa más barata y el enlace correspondiente. No redactes sumas, diferencias con el tope ni afirmaciones de que un escenario cabe en él: se calculan con las partidas.'

function cents(amount: string) {
  const normalized = amount.replace(/[ \u00a0\u202f]/g, '')
  const [whole, fraction] = (/,/.test(normalized) || /\.\d{3}(?:\.|$)/.test(normalized)
    ? normalized.replace(/\./g, '').replace(',', '.') : normalized).split('.')
  return Number(whole) * 100 + Number((fraction ?? '').padEnd(2, '0'))
}

const price = (n: number) => new Intl.NumberFormat('es-ES', { minimumFractionDigits: n % 100 ? 2 : 0, maximumFractionDigits: 2 }).format(n / 100) + ' €'
const cell = (s: string) => s.replace(/[|\r\n]/g, ' ').replace(/</g, '&lt;')
const withoutPrices = (s: string) => replaceEuroAmounts(s, '(véase el presupuesto)')

export function renderTripBudget(raw: unknown, goal: string) {
  const { itinerary, scenarios } = budgetSchema.parse(typeof raw === 'string' ? parseModelJson(raw) : raw)
  const capText = new RegExp(String.raw`\b(?:presupuesto|m[aá]ximo|tope|hasta|menos de)\b[^.!?\n\d]{0,30}(${amountPattern})\s*(?:€|EUR|euros?\b)`, 'i').exec(goal)?.[1]
  if (scenarios.some(s => s.items.some(item => item.min !== null && item.max !== null && cents(item.min) > cents(item.max))))
    throw new ModelFormatError('Indica los límites de cada partida de menor a mayor.')
  const cap = capText === undefined ? undefined : cents(capText)
  return [
    '### Presupuesto por confirmar',
    'Las estimaciones y los importes bajo supuestos no confirman que el viaje esté dentro del tope.',
    ...(cap === undefined ? [] : ['Tope indicado: **' + price(cap) + '**.']),
    '', ...scenarios.flatMap(scenario => {
      const parts = scenario.items.map(item => ({
        ...item, low: item.min === null ? null : cents(item.min), high: item.max === null ? null : cents(item.max),
      }))
      return ['#### ' + cell(withoutPrices(scenario.name)),
        '| Partida | Mínimo | Máximo | Evidencia o supuesto |', '| --- | --- | --- | --- |',
        ...parts.map(({ name, low, high, evidence, estimated }) => '| ' + [
          cell(withoutPrices(name)), low === null ? 'Por cotizar' : price(low), high === null ? 'Por cotizar' : price(high),
          (estimated ? 'Estimación · ' : '') + cell(withoutPrices(evidence)),
        ].join(' | ') + ' |'),
        '', ...(['low', 'high'] as const).flatMap((bound, i) => {
          const known = parts.flatMap(part => part[bound] === null ? [] : [part[bound]])
          if (!known.length) return []
          const complete = scenario.complete && known.length === parts.length
          const total = known.reduce((sum, value) => sum + value, 0)
          const estimated = parts.some(part => part.estimated)
          const label = (complete ? 'Total' : 'Subtotal conocido') + (i ? ' máximo' : ' mínimo') + (estimated ? ' estimado' : '')
          const delta = cap === undefined ? '' : total > cap
            ? ' · Supera el tope en ' + (complete ? '' : 'al menos ') + price(total - cap)
            : !complete ? '' : total === cap ? ' · Coincide con el tope' : ' · ' + price(cap - total) + ' por debajo del tope'
          return ['- **' + label + ':** ' + price(total) + delta + (complete && cap !== undefined && estimated && total <= cap ? ' (no acreditado)' : '')]
        }), '',
      ]
    }), withoutPrices(itinerary),
  ].join('\n')
}
