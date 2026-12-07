import { richBlocks } from '../rich-content.ts'
import { numericCell, primaryMetric } from '../rich-data.ts'

function isoDate(text: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false
  const date = new Date(text + 'T00:00:00Z')
  return Number.isFinite(+date) && date.toISOString().startsWith(text)
}

export function insightSeries(text: string) {
  for (const block of richBlocks(text)) {
    if (block.kind !== 'table' || block.rows.length < 2 || block.rows.length > 90 || !block.rows.every(row => isoDate(row[0]))) continue
    const days = block.rows.map(row => row[0])
    if (new Set(days).size !== days.length) continue
    const columns = []
    for (let index = 1; index < block.headings.length; index++) {
      const points = block.rows.map(row => ({ day: row[0], value: numericCell(row[index]) }))
      if (points.some(point => !point.value) || new Set(points.map(point => point.value?.unit)).size !== 1) continue
      const sorted = points.map(point => ({ day: point.day, ...point.value! })).sort((a, b) => a.day.localeCompare(b.day))
      const first = sorted[0], last = sorted[sorted.length - 1]
      const source = /^\s*Fuente:\s*([^\n\r]{1,180})$/im.exec(text)?.[1].trim()
      const change = first.value !== 0 ? (last.value - first.value) / Math.abs(first.value) : undefined
      columns.push({ heading: block.headings[index], label: block.headings[index], points: sorted, last, source, change })
    }
    const metric = primaryMetric(columns)
    if (metric) return metric
  }
}
