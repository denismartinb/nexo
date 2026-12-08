import { richBlocks } from '../rich-content.ts'
import { plainInline } from '../rich-inline-text.ts'

export function reportSummary(text: string) {
  const paragraphs = richBlocks(text.replace(/^\s*(?:\*\*|__)?(?:per[ií]odo|fuentes?|metodolog[ií]a)\s*(?:\*\*|__)?\s*:.*$/gim, '')).flatMap(block => block.kind === 'paragraph' &&
    !/^\s*(?:\*\*|__)?(?:c[aá]lculo|metodolog[ií]a|detalle|resumen|recomendaci[oó]n)\s*:?(?:\*\*|__)?\s*:?\s*$/i.test(block.text)
    ? [block.text] : [])
  return paragraphs.find(paragraph => /^(?:\*\*|__)?(?:mi recomendaci[oó]n|recomendaci[oó]n|te recomiendo|recomiendo|la mejor opci[oó]n)\b/i.test(paragraph))
    ?? paragraphs[0]
}

export function readReport(text: string, goal: string) {
  const blocks = richBlocks(text)
  const table = blocks.find(block => block.kind === 'table')
  if (!table?.rows.length) return
  const title = plainInline(blocks.flatMap(block => block.kind === 'heading' ? [block.text] : []).at(0) ?? 'Informe comparativo')
  const headlineIndex = table.headings.findIndex(heading => /^(?:titular|noticia)$/i.test(heading.trim()))
  const headline = headlineIndex >= 0 ? table.rows[0]?.[headlineIndex] : undefined
  const keyFacts = headline ? table.rows[0].filter((cell, index) => index !== headlineIndex && cell.trim() &&
    !/^(?:fuentes?|enlace|url|per[ií]odo|fecha)$/i.test(table.headings[index].trim())).join(' · ') : ''
  const columns = table.headings.map(heading => plainInline(heading).trim())
  const topicIndex = columns.findIndex(heading => /^tema$/i.test(heading))
  const quoteIndex = columns.findIndex(heading => /^qu[eé] dice$/i.test(heading))
  const pageIndex = columns.findIndex(heading => /^p[aá]ginas?$/i.test(heading))
  const citedRows = [topicIndex, quoteIndex, pageIndex].every(index => index >= 0)
  const facts = citedRows ? table.rows.filter(row => row[topicIndex] && row[quoteIndex] && row[pageIndex]).map(row =>
    row[topicIndex] + ': ' + row[quoteIndex] + ' (pág. ' + row[pageIndex] + ')') : []
  const description = headline ? '**' + headline + '**' + (keyFacts ? ' — ' + keyFacts : '')
    : citedRows ? facts.join(' · ') || undefined : reportSummary(text)
  const graph = text.startsWith('<!-- nexo:chart -->') || /\bgr[aá]fic[oa]\b/i.test(goal)
  const prices = /\bprecios?\b/i.test(title + ' ' + goal)
  return { table, title, description, graph, citedRows,
    action: graph ? 'Ver gráfico' : prices ? 'Ver tabla de precios' : 'Abrir informe',
    summary: graph ? 'He preparado el gráfico para que puedas comparar los datos.' : 'He reunido la información en una tabla para que puedas compararla.' }
}

export function chatProse(text: string) {
  if (/^\s*(?:\{\s*(?:"|\}|$)|\[\s*(?:\{|\[|"|\d|-\d|true\b|false\b|null\b|\]))/.test(text)) {
    return 'El resultado no está disponible en un formato legible.'
  }
  return text.replace(/^```json\b[^\r\n]*\r?\n[\s\S]*?(?:^```[ \t]*(?=\r?$)|(?![\s\S]))/gim, '').trim()
    || 'El resultado no está disponible en un formato legible.'
}
