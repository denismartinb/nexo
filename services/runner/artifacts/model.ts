import type { Cell, DeliverableDraft, DeliverableKind } from '../../../apps/web/src/deliverable-contract.ts'

export type DeliverableModel = (input: { system: string; prompt: string }) => Promise<string>

const shapes: Record<DeliverableKind, string> = {
  document: '{"title":"…","markdown":"…"}',
  table: '{"title":"…","columns":["…"],"rows":[["…",123,true,null]]}',
  chart: '{"title":"…","chart":{"type":"line o bar","label":"…","points":[{"category":"…","value":123}]}}',
  slides: '{"title":"…","slides":[{"title":"…","markdown":"…"}]}',
}
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Se esperaba un objeto de entregable.')
  return value as Record<string, unknown>
}
function string(value: unknown, limit: number) {
  if (typeof value !== 'string' || !value.trim() || value.length > limit || value.includes('\0')) throw new Error('Texto de entregable no válido.')
  return value.trim()
}
function array(value: unknown, max: number, min = 1): unknown[] {
  if (!Array.isArray(value) || value.length < min || value.length > max) throw new Error('Lista de entregable no válida.')
  return value
}
function cell(value: unknown): Cell {
  if (value === null || typeof value === 'boolean' || typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.length <= 1000 && !value.includes('\0')) return value
  throw new Error('Celda de entregable no válida.')
}

export function parseDeliverable(kind: DeliverableKind, text: string): DeliverableDraft {
  if (text.length > 250_000) throw new Error('El entregable es demasiado grande.')
  const data = object(JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i, '$1')))
  const title = string(data.title, 160)
  switch (kind) {
    case 'document': return { kind, title, markdown: string(data.markdown, 60_000) }
    case 'table': {
      const columns = array(data.columns, 24).map(value => string(value, 120))
      if (new Set(columns).size !== columns.length) throw new Error('Las columnas deben tener nombres distintos.')
      const rows = array(data.rows, 500, 0).map(value => {
        const row = array(value, columns.length, columns.length)
        return row.map(cell)
      })
      return { kind, title, columns, rows }
    }
    case 'chart': {
      const chart = object(data.chart), type = chart.type
      if (type !== 'line' && type !== 'bar') throw new Error('Tipo de gráfico no válido.')
      const points = array(chart.points, 120).map(value => {
        const point = object(value)
        if (typeof point.value !== 'number' || !Number.isFinite(point.value)) throw new Error('Valor de gráfico no válido.')
        return { category: string(point.category, 120), value: point.value }
      })
      return { kind, title, chart: { type, label: string(chart.label, 120), points } }
    }
    case 'slides': return { kind, title, slides: array(data.slides, 20).map(value => {
      const slide = object(value)
      return { title: string(slide.title, 160), markdown: string(slide.markdown, 3000) }
    }) }
  }
}

export async function generateDeliverable(model: DeliverableModel, kind: DeliverableKind, prompt: string, previous?: DeliverableDraft) {
  const instructions = {
    document: 'Escribe Markdown con secciones claras; no uses HTML ni imágenes.',
    table: 'Todas las filas tienen el mismo número de celdas que las columnas. Usa nombres de columna únicos.',
    chart: 'Elige type "line" o "bar". Usa valores numéricos y no inventes datos que parezcan reales.',
    slides: 'Escribe Markdown breve en cada diapositiva. No uses HTML, imágenes ni más de seis viñetas por diapositiva.',
  }
  return parseDeliverable(kind, await model({
    system: `Crea un entregable ${kind}. Devuelve exclusivamente un objeto JSON con esta forma: ${shapes[kind]}. ${instructions[kind]}`,
    prompt: previous ? JSON.stringify({ encargo: prompt, versionAnterior: previous }) : prompt,
  }))
}

export function vertexDeliverableModel(project: string, request: (url: string, body: object) => Promise<unknown>, maxTokens = 8192): DeliverableModel {
  const endpoint = `https://aiplatform.googleapis.com/v1/projects/${encodeURIComponent(project)}/locations/global/publishers/anthropic/models/claude-opus-5-5:rawPredict`
  return async ({ system, prompt }) => {
    const result = await request(endpoint, {
      anthropic_version: 'vertex-2023-10-16', max_tokens: maxTokens,
      output_config: { effort: 'low' }, system, messages: [{ role: 'user', content: prompt }],
    }) as { stop_reason?: string; content?: { type: string; text?: string }[] }
    if (result.stop_reason !== 'end_turn') throw new Error('El modelo no terminó de generar el entregable.')
    return result.content?.filter(block => block.type === 'text').map(block => block.text).join('') ?? ''
  }
}
