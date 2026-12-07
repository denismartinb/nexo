import PDFDocument from 'pdfkit'
import { createRequire } from 'node:module'
import { z } from 'zod'

const PptxGenJS: typeof import('pptxgenjs').default = createRequire(import.meta.url)('pptxgenjs')

const text = (max: number) => z.string().trim().min(1).max(max)
  .refine(value => !/(?:^|\n)\s*(?:#{1,6}\s|>\s?|[-*]\s|---\s*(?:$|\n))|\*\*|__|```|\[[^\]]+\]\(/.test(value))
const table = z.strictObject({ columns: z.array(text(28)).min(2).max(4), rows: z.array(z.array(text(42))).min(1).max(4) })
  .refine(value => value.rows.every(row => row.length === value.columns.length))
export const presentationSpec = z.strictObject({
  title: text(96),
  slides: z.array(z.strictObject({
    title: text(84), bullets: z.array(text(108)).min(1).max(4),
    table: table.optional(), notes: text(700),
  })).min(1).max(100),
})
export type Presentation = z.infer<typeof presentationSpec>
export const presentationMime = {
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pdf: 'application/pdf',
}
export const presentationPrompt = (count?: number) =>
  'Crea una presentación para entregar directamente, no un informe ni instrucciones para convertir texto en diapositivas. ' +
  (count ? `Devuelve exactamente ${count} diapositivas. ` : 'Devuelve entre 5 y 10 diapositivas, según el contenido. ') +
  'Devuelve solo JSON estricto: {title,slides:[{title,bullets,notes,table?}]}. Usa texto plano, sin Markdown, y títulos de hasta 84 caracteres. ' +
  'En cada diapositiva escribe entre 1 y 4 viñetas de hasta 108 caracteres y notas del ponente en notes (hasta 700 caracteres). ' +
  'Si hay cifras comparables, incluye tablas compactas con table:{columns:string[],rows:string[][]}, de 2 a 4 columnas y hasta 4 filas. ' +
  'Usa las cifras, unidades y conclusiones verificables del material adjunto. No inventes datos ni digas que faltan si están disponibles.'

const ink = '292422', accent = 'B23A24', paper = 'FFF8EF', pale = 'F7E8DB'
const pptScale = 72

export async function renderPresentation(deck: Presentation) {
  const pptx = new PptxGenJS()
  pptx.layout = 'LAYOUT_WIDE'
  pptx.title = deck.title
  pptx.author = 'Nexo'
  const pdf = new PDFDocument({ autoFirstPage: false, size: [960, 540], margin: 0, info: { Title: deck.title, Author: 'Nexo' } })
  const chunks: Buffer[] = []
  const finished = new Promise<Buffer>((resolve, reject) => {
    pdf.on('data', (chunk: Buffer) => chunks.push(chunk))
    pdf.once('end', () => resolve(Buffer.concat(chunks)))
    pdf.once('error', reject)
  })
  for (const [index, item] of deck.slides.entries()) {
    const slide = pptx.addSlide()
    slide.background = { color: paper }
    pdf.addPage()
    const rect = (x: number, y: number, w: number, h: number, fill: string) => {
      pdf.rect(x, y, w, h).fill('#' + fill)
      slide.addShape(pptx.ShapeType.rect, { x: x / pptScale, y: y / pptScale, w: w / pptScale, h: h / pptScale,
        rectRadius: 0, line: { transparency: 100 }, fill: { color: fill } })
    }
    const label = (value: string, x: number, y: number, w: number, h: number, size: number, color = ink, bold = false) => {
      pdf.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).fillColor('#' + color).text(value, x, y + 3, { width: w, height: h, ellipsis: true })
      slide.addText(value, { x: x / pptScale, y: y / pptScale, w: w / pptScale, h: h / pptScale,
        margin: 0, fontFace: 'Arial', fontSize: size, bold, color, valign: 'top', fit: 'shrink', breakLine: false, lang: 'es-ES' })
    }
    pdf.rect(0, 0, 960, 540).fill('#' + paper)
    rect(0, 0, 960, 8, accent)
    label('NEXO  /  PRESENTACIÓN', 52, 33, 600, 24, 15, accent, true)
    label(item.title, 52, 66, 856, 92, 36, ink, true)
    item.bullets.forEach((bullet, i) => {
      const y = 165 + i * 39
      rect(53, y + 10, 6, 6, accent)
      label(bullet, 72, y, 832, 37, 18)
    })
    if (item.table) {
      const y0 = 175 + 39 * item.bullets.length
      const cellW = 856 / item.table.columns.length
      for (const [rowIndex, row] of [item.table.columns, ...item.table.rows].entries()) {
        const y = y0 + 29 * rowIndex
        rect(52, y, 856, 28, rowIndex % 2 === 0 ? pale : 'FFFFFF')
        row.forEach((cell, col) => label(cell, 62 + cellW * col, y + 4, cellW - 20, 25, 12, ink, rowIndex === 0))
      }
    }
    rect(52, 499, 856, 1, 'E6CFC2')
    label(`${String(index + 1).padStart(2, '0')} / ${deck.slides.length}`, 52, 510, 300, 22, 13, accent, true)
    slide.addNotes(item.notes)
  }
  pdf.end()
  const [pdfBytes, pptxBytes] = await Promise.all([finished, pptx.write({ outputType: 'nodebuffer', compression: true })])
  return { pdf: pdfBytes, pptx: Buffer.from(pptxBytes as Buffer) }
}
