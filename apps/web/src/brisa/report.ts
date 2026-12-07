import { richBlocks } from '../rich-content'

export function readReport(text: string, goal: string) {
  const blocks = richBlocks(text)
  const table = blocks.find(block => block.kind === 'table')
  if (!table?.rows.length) return
  const title = blocks.flatMap(block => block.kind === 'heading' ? [block.text] : []).at(0) ?? 'Informe comparativo'
  const description = blocks.flatMap(block => block.kind === 'paragraph' ? [block.text] : []).at(0)
  const graph = text.startsWith('<!-- nexo:chart -->') || /\bgr[aá]fic[oa]\b/i.test(goal)
  const prices = /\bprecios?\b/i.test(title + ' ' + goal)
  return { table, title, description, graph,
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
