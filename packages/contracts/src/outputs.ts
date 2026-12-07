import { z } from 'zod'

const text = z.string().min(1).max(2000)
const short = z.string().min(1).max(160)
const number = z.number().finite()
const url = z.string().max(2048).refine(value => {
  if (/^\/(?:v1\/|a\/)[A-Za-z0-9_/?=&.%+-]+$/.test(value)) return true
  try { const parsed = new URL(value); return parsed.protocol === 'https:' && !parsed.username && !parsed.password } catch { return false }
}, 'Enlace no válido.')
const artifact = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
const point = z.object({ label: short, value: number }).strict()
const points = z.array(point).min(1).max(200)
const base = { title: short }
const shape = <T extends string, S extends z.ZodRawShape>(component: T, props: S) => z.object({ component: z.literal(component), props: z.object(props).strict() }).strict()

export const outputSchema = z.discriminatedUnion('component', [
  shape('comparison', { ...base, columns: z.array(short).min(1).max(12), rows: z.array(z.object({ cells: z.array(z.union([text, number, z.boolean(), z.null()])).max(12), recommended: z.boolean().optional(), reason: text.optional() }).strict()).max(200) }),
  shape('products', { ...base, items: z.array(z.object({ id: short, name: short, price: number.nonnegative(), currency: z.literal('EUR').default('EUR'), image: url.optional(), detail: text, url: url.optional() }).strict()).min(1).max(20) }),
  shape('line_chart', { ...base, points, unit: short.optional() }),
  shape('donut_chart', { ...base, points: z.array(point.extend({ value: number.nonnegative() })).min(1).max(20), unit: short.optional() }),
  shape('timeline', { ...base, days: z.array(z.object({ id: short, title: short, items: z.array(text).max(30) }).strict()).min(1).max(60) }),
  shape('map', { ...base, points: z.array(z.object({ id: short, label: short, lat: number.min(-85).max(85), lng: number.min(-180).max(180), detail: text.optional() }).strict()).min(1).max(100) }),
  shape('images', { ...base, images: z.array(z.object({ id: short, url, alt: text }).strict()).min(1).max(4) }),
  shape('canvas', { ...base, artifactId: artifact, thumbnail: url.optional(), detail: text.optional() }),
  shape('presentation', { ...base, slides: z.array(z.object({ title: short, text, image: url.optional() }).strict()).min(1).max(100), pdf: url.optional(), pptx: url.optional() }),
  shape('web', { ...base, artifactId: artifact, previewUrl: url, publishedUrl: url.optional() }),
  shape('live', { ...base, value: number, unit: short.optional(), updatedAt: number.nonnegative(), stream: z.string().regex(/^\/v1\/missions\/[A-Za-z0-9_-]+\/outputs\/[A-Za-z0-9_-]+\/events$/).optional() }),
  shape('email', { ...base, to: z.string().email().max(320), subject: short, body: text }),
  shape('steps', { ...base, items: z.array(z.object({ id: short, text, owner: z.enum(['nexo', 'user']), done: z.boolean() }).strict()).min(1).max(50) }),
  shape('sources', { ...base, body: text, sources: z.array(z.object({ title: short, url, excerpt: text.optional() }).strict()).min(1).max(30) }),
  shape('event', { ...base, start: z.string().datetime({ offset: true }), end: z.string().datetime({ offset: true }), location: short.optional(), description: text.optional() }),
  shape('quiz', { ...base, question: text, answers: z.array(short).min(2).max(6), correct: z.number().int().nonnegative().max(5), explanation: text }),
  shape('before_after', { ...base, before: url, after: url, alt: text }),
  shape('audio', { ...base, src: url, transcript: text, duration: number.positive().max(86400) }),
  shape('mini_app', { ...base, kind: z.enum(['mortgage', 'budget', 'split']), amount: number.min(0).max(100000000), rate: number.min(0).max(100).optional(), years: z.number().int().min(1).max(50).optional(), people: z.number().int().min(1).max(1000).optional() }),
  shape('achievement', { ...base, value: short, detail: text }),
])
export type Output = z.infer<typeof outputSchema>
export type OutputComponent = Output['component']
export function parseOutput(input: unknown): Output {
  const output = outputSchema.parse(input)
  if (output.component === 'comparison' && output.props.rows.some(row => row.cells.length !== output.props.columns.length)) throw new Error('Todas las filas deben tener las mismas columnas.')
  if (output.component === 'quiz' && output.props.correct >= output.props.answers.length) throw new Error('Respuesta fuera de rango.')
  if (output.component === 'event' && Date.parse(output.props.end) <= Date.parse(output.props.start)) throw new Error('La cita debe terminar después de empezar.')
  return output
}
export type OutputThreadItem = Output & { kind: 'output'; id: string; at: number }
