import { z } from 'zod'
const text = z.string().max(40_000)
const item = z.object({ value: text, label: text })
const base = { id: z.string().regex(/^[\w-]{1,128}$/) }
export const pdfBlock = z.discriminatedUnion('type', [
  z.object({ ...base, type: z.literal('cover'), eyebrow: text, title: text, subtitle: text }),
  z.object({ ...base, type: z.literal('section_header'), number: text, title: text }),
  z.object({ ...base, type: z.literal('heading'), text }), z.object({ ...base, type: z.literal('paragraph'), text }),
  z.object({ ...base, type: z.literal('kpis'), items: z.array(item).max(12) }),
  z.object({ ...base, type: z.literal('table'), columns: z.array(text).max(30), rows: z.array(z.array(text).max(30)).max(500), totalRow: z.array(text).max(30).optional() }),
  z.object({ ...base, type: z.literal('bar_chart'), title: text, bars: z.array(z.object({ label: text, value: z.number().finite(), highlight: z.boolean().optional() })).max(50) }),
  z.object({ ...base, type: z.literal('callouts'), items: z.array(item.extend({ accent: z.boolean().optional() })).max(12) }),
  z.object({ ...base, type: z.literal('toc') }), z.object({ ...base, type: z.literal('page_break') }),
  z.object({ ...base, type: z.literal('image'), url: z.string().max(300_000).regex(/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/=]+$/), caption: text.optional() }),
])
export const pdfSpec = z.object({ template: z.enum(['proposal','report','itinerary','invoice','cv','guide']), palette:z.enum(['brisa','grafito','musgo']),
  size:z.enum(['A4','Letter']), orientation:z.enum(['portrait','landscape']), brand:z.object({ name:text, logoUrl:z.string().optional() }).optional(), footer:text,
  blocks:z.array(pdfBlock).min(1).max(500) }).refine(value => new Set(value.blocks.map(block => block.id)).size === value.blocks.length, 'Identificadores repetidos.')
