type Block = { kind: 'heading' | 'paragraph'; text: string } | { kind: 'table'; headings: string[]; rows: string[][] }
const tableCells = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map(cell => cell.trim())

export function richBlocks(text: string): Block[] {
  const lines = text.split(/\r?\n/)
  const blocks: Block[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    if (!line) continue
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
