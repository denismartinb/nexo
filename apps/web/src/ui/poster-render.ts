import type { DesignRevision } from '../mission-types'

export type Layer = 'background' | 'title' | 'subtitle' | 'action'
const width = 250, height = 340

function linesOf(ctx: CanvasRenderingContext2D, text: string, max: number) {
  const lines: string[] = []
  let line = ''
  for (const char of text) {
    if (ctx.measureText(line + char).width > max) { lines.push(line.trim()); line = '' }
    line += char
  }
  if (line.trim()) lines.push(line.trim())
  return lines
}

export function drawPoster(canvas: HTMLCanvasElement, design: DesignRevision, selected?: Layer) {
  canvas.width = width * 3
  canvas.height = height * 3
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('No se puede dibujar el cartel en este navegador.')
  ctx.scale(3, 3)
  const rgb = design.background.slice(1).match(/../g)!.map(value => parseInt(value, 16) / 255)
  const luminance = rgb.map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4)
  const tokens = getComputedStyle(document.documentElement)
  const ink = tokens.getPropertyValue(luminance[0] * .2126 + luminance[1] * .7152 + luminance[2] * .0722 > .179 ? '--nx-design-dark' : '--nx-design-light').trim()
  ctx.fillStyle = design.background
  ctx.fillRect(0, 0, width, height)
  ctx.strokeStyle = ink
  ctx.globalAlpha = .55
  ctx.beginPath(); ctx.arc(184, 66, 40, 0, Math.PI * 2); ctx.stroke()
  ctx.globalAlpha = 1
  ctx.fillStyle = ink
  ctx.textBaseline = 'top'
  function text(value: string, size: number, weight: number, top: number, maxHeight: number): void {
    ctx!.font = weight + ' ' + size + 'px system-ui'
    const lines = linesOf(ctx!, value, 206)
    if (lines.length * size > maxHeight) return text(value, size - 1, weight, top, maxHeight)
    for (const [index, line] of lines.entries()) ctx!.fillText(line, 22, top + index * size)
  }
  text(design.title, design.titleSize, 750, 116, 115)
  text(design.subtitle, 15, 500, 240, 30)
  text(design.action, 13, 700, 294, 16)
  if (selected) {
    const box = { background: [2, 2, 246, 336], title: [17, 112, 216, 122],
      subtitle: [17, 236, 216, 41], action: [17, 286, 216, 33] }[selected]
    ctx.strokeStyle = tokens.getPropertyValue('--nx-select').trim(); ctx.lineWidth = 2
    ctx.strokeRect(box[0], box[1], box[2], box[3])
  }
}

export async function exportPoster(design: DesignRevision, format: 'png' | 'pdf') {
  const canvas = document.createElement('canvas')
  drawPoster(canvas, design)
  const raster = await new Promise<Blob>((resolve, reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('No se ha podido exportar el cartel.')),
    format === 'png' ? 'image/png' : 'image/jpeg', .95))
  const blob = format === 'png' ? raster : imagePdf(raster, canvas.width, canvas.height)
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = 'cartel-v' + design.version + '.' + format
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function imagePdf(jpeg: Blob, pixelsX: number, pixelsY: number) {
  const draw = `q ${width} 0 0 ${height} 0 0 cm /Im0 Do Q`
  const objects: BlobPart[][] = [
    ['<< /Type /Catalog /Pages 2 0 R >>'],
    ['<< /Type /Pages /Kids [3 0 R] /Count 1 >>'],
    [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} ${height}] /Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>`],
    [`<< /Type /XObject /Subtype /Image /Width ${pixelsX} /Height ${pixelsY} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpeg.size} >>\nstream\n`, jpeg, '\nendstream'],
    [`<< /Length ${draw.length} >>\nstream\n${draw}\nendstream`],
  ]
  const header = '%PDF-1.4\n'
  let offset = header.length
  const refs = objects.map((content, index) => {
    const start = offset
    const blob = new Blob([`${index + 1} 0 obj\n`, ...content, '\nendobj\n'])
    offset += blob.size
    return { start, blob }
  })
  const xref = refs.map(({ start }) => String(start).padStart(10, '0') + ' 00000 n \n').join('')
  return new Blob([header, ...refs.map(({ blob }) => blob), `xref\n0 6\n0000000000 65535 f \n${xref}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`], { type: 'application/pdf' })
}
