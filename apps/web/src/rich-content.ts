type Block = { kind: 'heading' | 'paragraph' | 'quote'; text: string } | { kind: 'rule' } | { kind: 'table'; headings: string[]; rows: string[][] }
  | { kind: 'list'; ordered: boolean; items: string[] } | { kind: 'code'; language: string; text: string }
  | { kind: 'image'; alt: string; url: string } | { kind: 'video'; alt: string; url: string }
const tableCells = (line: string) => line.trim().replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map(cell => cell.trim().replaceAll('\\|', '|'))

/** Texto breve de una tarjeta; el contenido completo sigue en la misión. */
export function plainExcerpt(text: string, limit = 140) {
  const plain = richBlocks(text.slice(0, Math.max(1000, limit * 4))).flatMap(block =>
    block.kind === 'heading' || block.kind === 'paragraph' ? [block.text] : block.kind === 'list' ? block.items : [])
    .join(' ').replace(/!?\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/\*\*|__|~~|`/g, '')
    .replace(/(?<!\w)[*_]([^*_]+)[*_](?!\w)/g, '$1').replace(/\s+/g, ' ').trim()
  const chars = Array.from(plain)
  if (chars.length <= limit) return plain
  let short = chars.slice(0, limit - 1).join('')
  if (chars[limit - 1] !== ' ' && !/\s$/.test(short) && /\s/.test(short)) short = short.replace(/\s+\S*$/, '')
  return short.trimEnd() + '…'
}

export function richBlocks(text: string): Block[] {
  const lines = text.split(/\r?\n/)
  const blocks: Block[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line || line === '<!-- nexo:chart -->') continue
    const fence = /^```([\w-]*)\s*$/.exec(line)
    if (fence) {
      const code: string[] = []
      while (i + 1 < lines.length && !/^```\s*$/.test(lines[i + 1].trim())) code.push(lines[++i])
      if (i + 1 < lines.length) i++
      blocks.push({ kind: 'code', language: fence[1], text: code.join('\n') })
      continue
    }
    const video = /^!\[([^\]]*)\]\((\/v1\/missions\/[a-zA-Z0-9_-]{1,128}\/videos\/[a-f0-9]{64})\)\s*$/.exec(line)
    if (video) { blocks.push({ kind: 'video', alt: video[1], url: video[2] }); continue }
    const image = /^!\[([^\]]*)\]\(((?:https:\/\/[^\s)]+|\/v1\/missions\/[a-zA-Z0-9_-]{1,128}\/images\/[a-f0-9]{64}))\)\s*$/.exec(line)
    if (image) { blocks.push({ kind: 'image', alt: image[1], url: image[2] }); continue }
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(line)) { blocks.push({ kind: 'rule' }); continue }
    if (/^>\s?/.test(line)) { blocks.push({ kind: 'quote', text: line.replace(/^>\s?/, '') }); continue }
    const list = /^(?:([-*])|\d+[.)])\s+(.+)$/.exec(line)
    if (list) {
      const ordered = !list[1], items = [list[2]]
      while (i + 1 < lines.length) {
        const next = /^(?:([-*])|\d+[.)])\s+(.+)$/.exec(lines[i + 1].trim())
        if (!next || !next[1] !== ordered) break
        items.push(next[2]); i++
      }
      blocks.push({ kind: 'list', ordered, items }); continue
    }
    const headings = tableCells(line)
    if (line.includes('|') && headings.length > 1 && lines[i + 1]?.includes('|')) {
      const separator = tableCells(lines[i + 1])
      if (separator.length === headings.length && separator.every(cell => /^:?-{3,}:?$/.test(cell))) {
        i++
        const rows: string[][] = []
        while (lines[i + 1]?.includes('|') && tableCells(lines[i + 1]).length === headings.length) rows.push(tableCells(lines[++i]))
        blocks.push({ kind: 'table', headings, rows })
        continue
      }
    }
    const heading = /^#{1,6}\s+(.+)$/.exec(line)
    blocks.push(heading ? { kind: 'heading', text: heading[1] } : { kind: 'paragraph', text: line })
  }
  return blocks
}
