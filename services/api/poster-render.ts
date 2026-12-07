import { Resvg } from '@resvg/resvg-js'
import { z } from 'zod'
import type { GeneratedImage } from './image-generator.ts'

const field = (max: number) => z.string().trim().min(2).max(max)
  .refine(text => !/[\[\]{}<>\r\n]|\b(?:por confirmar|pendiente de definir|dd\/mm|tu evento aqu[ií])\b/i.test(text))
export const posterSpec = z.object({
  title: field(90), date: field(100), place: field(140), tagline: field(110).optional(),
  proposedDate: z.boolean(), proposedPlace: z.boolean(),
  illustration: z.string().trim().min(5).max(650),
}).strict()
type Poster = z.infer<typeof posterSpec>

const xml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
const wrap = (text: string, limit: number) => text.split(/\s+/).reduce<string[]>((lines, word) => {
  const i = lines.length - 1
  if (i >= 0 && lines[i].length + word.length + 1 <= limit) lines[i] += ' ' + word
  else lines.push(word)
  return lines
}, [])

export function posterLabels(spec: Poster) {
  return [
    [spec.proposedDate ? 'Fecha propuesta' : 'Fecha', spec.date],
    [spec.proposedPlace ? 'Lugar propuesto' : 'Lugar', spec.place],
  ]
}

export function renderPoster(spec: Poster, background: GeneratedImage) {
  let y = 90
  const text: string[] = []
  function line(value: string, size: number, fill: string, limit: number, bold = false) {
    for (const row of wrap(value, limit)) {
      const boundedSize = Math.min(size, Math.floor(850 / (Math.max(1, row.length) * 0.63)))
      text.push(`<text x="500" y="${y}" text-anchor="middle" font-size="${boundedSize}" fill="${fill}" font-weight="${bold ? 700 : 400}">${xml(row)}</text>`)
      y += Math.ceil(size * 1.12)
    }
  }
  line(spec.title, 64, '#fff9ef', 22, true)
  if (spec.tagline) line(spec.tagline, 30, '#fff9ef', 43)
  const imageY = y + 10
  y = imageY + 585
  for (const [label, value] of posterLabels(spec)) {
    line(label.toUpperCase(), 24, '#ffce78', 40, true)
    y += 16
    line(value, 42, '#fff9ef', 36, true)
    y += 16
  }
  return Buffer.from(new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="${y}" viewBox="0 0 1000 ${y}">
  <rect width="1000" height="${y}" fill="#182b27"/>
  <image x="48" y="${imageY}" width="904" height="524" preserveAspectRatio="xMidYMid slice" href="data:${background.mimeType};base64,${background.data.toString('base64')}"/>
  <rect x="48" y="${imageY}" width="904" height="524" fill="none" stroke="#ffce78" stroke-width="3"/>
  <g font-family="Liberation Sans">${text.join('')}</g></svg>`,
  { font: { defaultFontFamily: 'Liberation Sans' } }).render().asPng())
}
