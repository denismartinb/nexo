import { existsSync } from 'node:fs'
import { Resvg } from '@resvg/resvg-js'
import { z } from 'zod'

export const infographicAccent = z.enum(['blue', 'violet', 'emerald', 'amber', 'rose', 'slate'])
const accentSet = new Set<string>(infographicAccent.options)
const clipWords = (value: string, max: number) => {
  if (value.length <= max) return value
  const cut = value.slice(0, max)
  const space = cut.lastIndexOf(' ')
  return (space > max * 0.6 ? cut.slice(0, space) : cut).trimEnd()
}
export function formatInfographicSource(value: string) {
  return value.replace(/https?:\/\/[^\s)]+/gi, raw => {
    try {
      const host = new URL(raw.replace(/[.,;:]+$/, '')).hostname.replace(/^www\./i, '')
      return host || raw
    } catch {
      return raw
    }
  }).replace(/\s{2,}/g, ' ').trim()
}
const clipped = (max: number) => z.string().trim().min(1).transform(value => clipWords(value, max))
const sourceClipped = (max: number) => z.string().trim().min(1).transform(value => clipWords(formatInfographicSource(value), max))
const optionalClipped = (max: number) => z.string().nullish().transform(value => {
  const clean = value?.trim()
  return clean ? clipWords(clean, max) : undefined
})
const optionalSourceClipped = (max: number) => z.string().nullish().transform(value => {
  const clean = value?.trim()
  return clean ? clipWords(formatInfographicSource(clean), max) : undefined
})

const monthPattern = '(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre|ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)'
const spanishDateRegex = new RegExp(`\\b(\\d{1,2})\\s*(?:de\\s+)?(${monthPattern})\\b`, 'gi')
const monthCanonical: Record<string, string> = {
  enero: 'ene', ene: 'ene', febrero: 'feb', feb: 'feb', marzo: 'mar', mar: 'mar',
  abril: 'abr', abr: 'abr', mayo: 'may', may: 'may', junio: 'jun', jun: 'jun',
  julio: 'jul', jul: 'jul', agosto: 'ago', ago: 'ago', septiembre: 'sep', setiembre: 'sep', sep: 'sep',
  octubre: 'oct', oct: 'oct', noviembre: 'nov', nov: 'nov', diciembre: 'dic', dic: 'dic',
}
function extractDayMonthKeys(text: string) {
  const found = new Map<string, string>()
  for (const match of text.matchAll(spanishDateRegex)) {
    const day = String(Number(match[1]))
    const mon = monthCanonical[match[2].toLowerCase()]
    if (!mon) continue
    const key = `${day}-${mon}`
    if (!found.has(key)) found.set(key, `${day} ${mon}`)
  }
  return found
}

export function checkInfographicFidelity(spec: InfographicSpec, inputs: string[]): string[] {
  const sourceText = inputs.join('\n')
  const sourceDates = extractDayMonthKeys(sourceText)
  if (sourceDates.size < 2) return []
  const hasMultipleDeadlines = /\b(compromisos?|plazos?|fechas?|hitos?|calendario)\b/i.test(sourceText)
  if (!hasMultipleDeadlines) return []
  const renderedText = [
    spec.title,
    spec.subtitle ?? '',
    ...(spec.highlights ?? []).map(h => `${h.value} ${h.label}`),
    ...spec.cards.map(c => `${c.headline} ${c.summary}`),
  ].join('\n')
  const renderedDates = extractDayMonthKeys(renderedText)
  const collapsesToSingleDeadline = /\b(antes\s+del|para\s+el|hasta\s+el)\s+\d{1,2}\s*(?:de\s+)?[a-záéíóú]+/i.test(renderedText)
  if (collapsesToSingleDeadline && renderedDates.size === 1) {
    const allDates = [...sourceDates.values()].join(', ')
    return [`La fuente recoge varios plazos distintos (${allDates}); no los simplifiques a una única fecha cerrada ni afirmes que todos vencen en una sola fecha.`]
  }
  return []
}

export const infographicSchema = z.object({
  kicker: optionalClipped(64),
  title: clipped(120),
  subtitle: optionalClipped(180),
  highlights: z.array(z.object({
    value: clipped(32),
    label: clipped(96),
  })).nullish().transform(items => items?.slice(0, 3)),
  cards: z.array(z.object({
    tag: clipped(40),
    date: optionalClipped(32),
    headline: clipped(140),
    summary: clipped(360),
    source: sourceClipped(96),
    accent: z.string().nullish().transform(value =>
      value && accentSet.has(value.toLowerCase()) ? value.toLowerCase() as z.infer<typeof infographicAccent> : undefined),
  })).min(1).transform(items => items.slice(0, 6)),
  footer: optionalSourceClipped(420),
})

export type InfographicSpec = z.infer<typeof infographicSchema>

const palettes: Record<z.infer<typeof infographicAccent>, { pillBg: string; pillInk: string; bar: string }> = {
  blue: { pillBg: '#DBEAFE', pillInk: '#1D4ED8', bar: '#2563EB' },
  violet: { pillBg: '#EDE9FE', pillInk: '#6D28D9', bar: '#7C3AED' },
  emerald: { pillBg: '#D1FAE5', pillInk: '#047857', bar: '#059669' },
  amber: { pillBg: '#FEF3C7', pillInk: '#B45309', bar: '#D97706' },
  rose: { pillBg: '#FFE4E6', pillInk: '#BE123C', bar: '#E11D48' },
  slate: { pillBg: '#E2E8F0', pillInk: '#334155', bar: '#475569' },
}
const defaultAccents: z.infer<typeof infographicAccent>[] = ['blue', 'violet', 'emerald', 'amber', 'rose', 'slate']

const fontCandidates = [
  '/usr/share/fonts/truetype/liberation/LiberationSans-Regular.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
]

function availableFonts() {
  return fontCandidates.filter(path => existsSync(path))
}

function escapeXml(text: string) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

function bindUnits(text: string) {
  return text.replace(/(\d)\s+(%|M\$|B\$|USD|EUR|\$|€)(?=$|[\s.,;:)])/gi, '$1\u00A0$2')
}

function wrapText(text: string, maxChars: number, maxLines: number): string[] {
  const words = bindUnits(text.trim().replace(/\s+/g, ' ')).split(' ')
  const lines: string[] = []
  let current = ''
  for (let i = 0; i < words.length; i++) {
    const word = words[i]!
    const candidate = current ? current + ' ' + word : word
    if (candidate.length <= maxChars) {
      current = candidate
      continue
    }
    if (current) {
      lines.push(current)
      if (lines.length === maxLines) {
        const last = lines[maxLines - 1]!
        lines[maxLines - 1] = last.length >= maxChars ? last.slice(0, maxChars - 1).trimEnd() + '…' : last + '…'
        return lines
      }
    }
    current = word.length > maxChars ? word.slice(0, maxChars - 1) + '…' : word
  }
  if (current && lines.length < maxLines) lines.push(current)
  return lines
}

function renderTspans(lines: string[], x: number, startY: number, lineHeight: number) {
  return lines.map((line, idx) =>
    `<tspan x="${x}" y="${startY + idx * lineHeight}">${escapeXml(line)}</tspan>`).join('')
}

export function buildInfographicSvg(spec: InfographicSpec) {
  const width = 1200
  const padX = 52
  const font = 'Liberation Sans, DejaVu Sans, sans-serif'
  const titleLines = wrapText(spec.title, 54, 3)
  const subtitleLines = spec.subtitle ? wrapText(spec.subtitle, 96, 2) : []
  const headerH = 74 + titleLines.length * 44 + (subtitleLines.length ? subtitleLines.length * 26 + 14 : 0) + 28

  const parts: string[] = []
  let cursorY = headerH + 34

  // Optional KPI / Highlights strip
  const highlights = spec.highlights?.slice(0, 3) ?? []
  if (highlights.length) {
    const gap = 20
    const colW = Math.floor((width - padX * 2 - gap * (highlights.length - 1)) / highlights.length)
    const stripH = 112
    highlights.forEach((item, index) => {
      const x = padX + index * (colW + gap)
      const valueText = bindUnits(item.value)
      const valueSize = valueText.length > 18 ? 21 : valueText.length > 12 ? 25 : 30
      const labelLines = wrapText(item.label, Math.max(26, Math.floor((colW - 44) / 7.8)), 2)
      parts.push(`
        <rect x="${x}" y="${cursorY}" width="${colW}" height="${stripH}" rx="16" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="1.5"/>
        <text x="${x + 22}" y="${cursorY + 44}" font-family="${font}" font-size="${valueSize}" font-weight="700" fill="#0F172A">${escapeXml(valueText)}</text>
        <text font-family="${font}" font-size="14" font-weight="400" fill="#475569">${renderTspans(labelLines, x + 22, cursorY + 70, 19)}</text>
      `)
    })
    cursorY += stripH + 28
  }

  // Cards in 2-column responsive grid
  const gap = 24
  const cardW = Math.floor((width - padX * 2 - gap) / 2)
  for (let i = 0; i < spec.cards.length; i += 2) {
    const row = spec.cards.slice(i, i + 2)
    const isSingle = row.length === 1
    const effectiveW = isSingle ? width - padX * 2 : cardW
    const headlineMax = isSingle ? 84 : 42
    const summaryMax = isSingle ? 124 : 58

    const measured = row.map((card, colIdx) => {
      const headlineLines = wrapText(card.headline, headlineMax, 3)
      const summaryLines = wrapText(card.summary, summaryMax, 7)
      const height = 24 + 28 + 18 + headlineLines.length * 27 + 12 + summaryLines.length * 21 + 24 + 26
      const accent = card.accent ?? defaultAccents[(i + colIdx) % defaultAccents.length]!
      return { card, headlineLines, summaryLines, height, palette: palettes[accent] }
    })
    const rowH = Math.max(...measured.map(item => item.height), 190)

    measured.forEach((item, colIdx) => {
      const x = padX + colIdx * (cardW + gap)
      const pillText = item.card.tag.toUpperCase()
      const pillW = Math.min(effectiveW - 140, Math.max(84, pillText.length * 8.4 + 24))
      const headlineY = cursorY + 76
      const summaryY = headlineY + item.headlineLines.length * 27 + 8
      const sourceY = cursorY + rowH - 22
      parts.push(`
        <rect x="${x}" y="${cursorY}" width="${effectiveW}" height="${rowH}" rx="18" fill="#FFFFFF" stroke="#E2E8F0" stroke-width="1.5"/>
        <rect x="${x}" y="${cursorY}" width="6" height="${rowH}" rx="3" fill="${item.palette.bar}"/>
        <rect x="${x + 24}" y="${cursorY + 22}" width="${pillW}" height="26" rx="13" fill="${item.palette.pillBg}"/>
        <text x="${x + 24 + pillW / 2}" y="${cursorY + 39}" text-anchor="middle" font-family="${font}" font-size="11.5" font-weight="700" letter-spacing="0.6" fill="${item.palette.pillInk}">${escapeXml(pillText)}</text>
        ${item.card.date ? `<text x="${x + effectiveW - 22}" y="${cursorY + 39}" text-anchor="end" font-family="${font}" font-size="12.5" font-weight="700" fill="#64748B">${escapeXml(item.card.date)}</text>` : ''}
        <text font-family="${font}" font-size="19.5" font-weight="700" fill="#0F172A">${renderTspans(item.headlineLines, x + 24, headlineY, 27)}</text>
        <text font-family="${font}" font-size="14.5" font-weight="400" fill="#334155">${renderTspans(item.summaryLines, x + 24, summaryY, 21)}</text>
        <line x1="${x + 24}" y1="${sourceY - 22}" x2="${x + effectiveW - 24}" y2="${sourceY - 22}" stroke="#F1F5F9" stroke-width="1.5"/>
        <text x="${x + 24}" y="${sourceY}" font-family="${font}" font-size="12.5" font-weight="700" fill="#64748B">Fuente: ${escapeXml(item.card.source)}</text>
      `)
    })
    cursorY += rowH + gap
  }

  // Footer
  const footerLines = spec.footer ? wrapText(spec.footer, 124, 4) : []
  const footerH = footerLines.length ? 30 + footerLines.length * 20 + 28 : 28
  const totalH = cursorY + footerH

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${totalH}" viewBox="0 0 ${width} ${totalH}">
  <defs>
    <linearGradient id="hdr" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="#0F172A"/>
      <stop offset="100%" stop-color="#1E293B"/>
    </linearGradient>
    <linearGradient id="accentBar" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#38BDF8"/>
      <stop offset="50%" stop-color="#6366F1"/>
      <stop offset="100%" stop-color="#10B981"/>
    </linearGradient>
  </defs>
  <rect width="${width}" height="${totalH}" fill="#F8FAFC"/>
  <rect width="${width}" height="${headerH}" fill="url(#hdr)"/>
  <rect y="${headerH - 5}" width="${width}" height="5" fill="url(#accentBar)"/>
  ${spec.kicker ? `<text x="${padX}" y="48" font-family="${font}" font-size="13" font-weight="700" letter-spacing="1.6" fill="#38BDF8">${escapeXml(spec.kicker.toUpperCase())}</text>` : ''}
  <text font-family="${font}" font-size="36" font-weight="700" fill="#FFFFFF">${renderTspans(titleLines, padX, spec.kicker ? 94 : 78, 44)}</text>
  ${subtitleLines.length ? `<text font-family="${font}" font-size="16.5" font-weight="400" fill="#CBD5E1">${renderTspans(subtitleLines, padX, (spec.kicker ? 94 : 78) + titleLines.length * 44 + 4, 26)}</text>` : ''}
  ${parts.join('\n')}
  ${footerLines.length ? `
    <line x1="${padX}" y1="${cursorY + 6}" x2="${width - padX}" y2="${cursorY + 6}" stroke="#E2E8F0" stroke-width="1.5"/>
    <text font-family="${font}" font-size="13" font-weight="400" fill="#64748B">${renderTspans(footerLines, padX, cursorY + 34, 20)}</text>
  ` : ''}
</svg>`
  return svg
}

export function renderInfographicPng(spec: InfographicSpec): Buffer {
  const validated = infographicSchema.parse(spec)
  const svg = buildInfographicSvg(validated)
  const fontFiles = availableFonts()
  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: 1600 },
    font: {
      fontFiles,
      loadSystemFonts: fontFiles.length === 0,
      defaultFontFamily: 'Liberation Sans',
    },
  })
  return Buffer.from(resvg.render().asPng())
}
