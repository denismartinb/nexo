import { richBlocks } from './rich-content.ts'

type Metric = { label: string; value: string }
const plain = (value: string) => value.replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/https?:\/\/\S+/g, '').replace(/[*`_]/g, '').trim()
const money = /(?<![\p{L}\d])(?:(USD|EUR|GBP|US\$|[$€£])\s*:?\s*(-?\d+(?:[.,]\d+)*(?:[\u00a0\u202f ]\d{3})*(?:[.,]\d+)?)|(-?\d+(?:[.,]\d+)*(?:[\u00a0\u202f ]\d{3})*(?:[.,]\d+)?)\s*(USD|EUR|GBP|[$€£]))(?![\p{L}\d])/giu
const historical = /\b(?:ayer|anterior|hist[oó]ric[oa]|objetivo|umbral|predicci[oó]n|proyecci[oó]n|m[aá]xim[oa]|m[ií]nim[oa]|rango|entre|estimad[oa]|aproximad[oa](?:mente)?)\b/i

/** Presenta sólo datos explícitos del resultado, sin convertir divisas ni inventar tendencias. */
export function reminderWidget(title: string, result: string) {
  const blocks = richBlocks(result)
  const text = blocks.flatMap(block => block.kind === 'table' ? block.rows.map(row => row.map(plain).join(' · ')) :
    block.kind === 'list' ? block.items.map(plain) : ['heading', 'paragraph'].includes(block.kind) && 'text' in block ? [plain(block.text)] : [])
  const heading = blocks.find(block => block.kind === 'heading')
  const resultTitle = heading && 'text' in heading ? plain(heading.text) : ''
  const shortTitle = plain(title)
  const widgetTitle = /\b(?:bitcoin|btc)\b/i.test(title) && !/ethereum|\beth\b|solana/i.test(title) ? 'Bitcoin · BTC' :
    resultTitle && resultTitle.length <= 64 ? resultTitle : shortTitle.length <= 64 && !/^(?:consulta|busca|comprueba|revisa|obt[eé]n|dime)\b/i.test(shortTitle) ? shortTitle : 'Último resultado'
  const metrics: Metric[] = []
  const lines = blocks.flatMap(block => block.kind === 'table' ? block.rows.flatMap(row => historical.test(row.map(plain).join(' ')) ? [] : [
    row.map((cell, index) => {
      const column = plain(block.headings[index])
      return historical.test(column) ? '' : /^(?:USD|EUR|GBP|[$€£])$/i.test(column) ? `${column} ${plain(cell)}` : plain(cell)
    }).join(' '),
  ]) : block.kind === 'list' ? block.items.map(plain) : block.kind === 'paragraph' ? [plain(block.text)] : [])
  const unavailable = /\b(?:no (?:he podido|se ha podido|pude|dispongo|disponible|verificad[oa])|sin (?:datos|cotizaci[oó]n)|no hay (?:datos|precio))\b/i.test(text.join(' '))
  if (!unavailable) for (const line of lines) {
    if (historical.test(line)) continue
    for (const match of line.matchAll(money)) {
      const label = (match[1] ?? match[4]).toUpperCase().replace('US$', 'USD')
      const value = match[2] ?? match[3]
      if (!metrics.some(metric => metric.label === label)) metrics.push({ label, value })
    }
    if (metrics.length >= 2) break
  }
  return { title: widgetTitle, metrics: metrics.slice(0, 2), text: text.filter(line => line !== resultTitle).join('\n') || 'Tu recordatorio está listo.' }
}
