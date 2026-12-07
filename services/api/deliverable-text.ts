import { z } from 'zod'

const cell = z.union([z.string().max(1500), z.number(), z.null()])
const report = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1200).optional(),
  table: z.object({ headers: z.array(z.string().trim().min(1).max(120)).min(2).max(12),
    rows: z.array(z.array(cell).max(12)).min(1).max(100) }).strict(),
  note: z.string().trim().max(1200).optional(),
  sources: z.array(z.union([z.url({ protocol: /^https$/ }), z.object({
    title: z.string().trim().min(1).max(120), url: z.url({ protocol: /^https$/ }),
  }).strict()])).max(12).optional(),
}).strict().refine(({ table }) => table.rows.every(row => row.length === table.headers.length))
const chart = z.object({
  title: z.string().trim().min(1).max(120),
  description: z.string().trim().max(1200).optional(),
  points: z.array(z.object({ label: z.string().trim().min(1).max(120), value: z.number() }).strict()).min(2).max(20),
}).strict()
const singleLine = (text: string) => text.replace(/\s+/g, ' ').trim()
const rowText = (row: (string | number | null)[]) => '| ' + row.map(cell => singleLine(String(cell ?? '—')).replaceAll('|', '\\|')).join(' | ') + ' |'

export function normalizeDeliverable(text: string): string | undefined {
  const trimmed = text.trim()
  const fenced = /(?:^|\n)```json[ \t]*\r?\n([\s\S]*?)\r?\n```[ \t]*(?=\r?\n|$)/i.exec(trimmed)
    ?? /^```[ \t]*\r?\n([\s\S]*?)\r?\n```$/i.exec(trimmed)
  const content = fenced?.[1].trim() ?? trimmed
  if (!/^\{\s*(?:"|\}|$)|^\[\s*(?:\{|\[|"|\d|-\d|true\b|false\b|null\b|\]|$)/.test(content) && !/(?:^|\n)```json\b/i.test(trimmed)) return trimmed
  let value: unknown
  try { value = JSON.parse(content) } catch { return undefined }
  const table = report.safeParse(value)
  const graph = chart.safeParse(value)
  if (!table.success && !graph.success) return undefined
  const data = table.success ? table.data : graph.data!
  const { headers, rows } = table.success ? table.data.table : {
    headers: ['Categoría', 'Valor'], rows: graph.data!.points.map(({ label, value }) => [label, value]),
  }
  return [graph.success && '<!-- nexo:chart -->', '# ' + singleLine(data.title), data.description && singleLine(data.description),
    [rowText(headers), rowText(headers.map(() => '---')), ...rows.map(rowText)].join('\n'),
    table.data?.note && singleLine(table.data.note),
    table.data?.sources?.length && '## Fuentes\n' + table.data.sources.map(source => {
      const url = new URL(typeof source === 'string' ? source : source.url)
      return '- [' + url.hostname + '](' + url.href.replaceAll(')', '%29') + ')'
    }).join('\n'),
  ].filter(Boolean).join('\n\n')
}

export async function publicDeliverable(output: string, retry: () => Promise<string>) {
  const normalized = normalizeDeliverable(output)
  if (normalized) return normalized
  return normalizeDeliverable(await retry()) || 'No he podido preparar el resultado en un formato legible.'
}
