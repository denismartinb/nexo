import { plainInline } from './rich-inline-text.ts'

export type NumericCell = { value: number; unit: string }

/** Conserva la unidad; los separadores ambiguos no se convierten en cifras inventadas. */
export function numericCell(text: string): NumericCell | undefined {
  const match = /^\s*([€$£])?\s*(-?[\d.,\s\u00a0\u202f]+)\s*(%|€|\$|£|EUR|USD|GBP)?\s*$/i.exec(text)
  if (!match || match[1] && match[3]) return
  let value = match[2].trim()
  if (/\s/.test(value) && !/^-?\d{1,3}(?:[\s\u00a0\u202f]\d{3})+(?:[.,]\d+)?$/.test(value)) return
  value = value.replace(/\s/g, '')
  if (value.includes(',') && value.includes('.')) {
    const decimal = value.lastIndexOf(',') > value.lastIndexOf('.') ? ',' : '.'
    const thousands = decimal === ',' ? '.' : ','
    const parts = value.split(decimal)
    if (parts.length !== 2 || !/^\d+$/.test(parts[1])) return
    const groups = parts[0].split(thousands)
    if (!/^-?\d{1,3}$/.test(groups[0]) || groups.slice(1).some(group => !/^\d{3}$/.test(group))) return
    value = groups.join('') + '.' + parts[1]
  } else if (/[,.]/.test(value)) {
    const parts = value.split(/[,.]/)
    if (parts.length > 2) {
      if (!/^-?\d{1,3}$/.test(parts[0]) || parts.slice(1).some(group => !/^\d{3}$/.test(group))) return
      value = parts.join('')
    } else {
      if (/^-?\d{1,3}$/.test(parts[0]) && parts[1]?.length === 3) return
      value = value.replace(',', '.')
    }
  }
  if (!/^-?\d+(?:\.\d+)?$/.test(value)) return
  const number = Number(value)
  if (!Number.isFinite(number) || Math.abs(number) > 1e15) return
  const unit = (match[1] ?? match[3] ?? '').toUpperCase().replace('EUR', '€').replace('USD', '$').replace('GBP', '£')
  return { value: number, unit }
}

export function numericColumns(headings: string[], rows: string[][]) {
  return headings.flatMap((heading, index) => {
    if (!index) return []
    const cells = rows.map(row => numericCell(row[index] ?? '')).filter((cell): cell is NumericCell => !!cell)
    return cells.length >= 2 && new Set(cells.map(cell => cell.unit)).size === 1 ? [{ index, heading }] : []
  })
}

export const searchText = (text: string) => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('es')

export function primaryMetric<T extends { heading: string }>(columns: T[]): T | undefined {
  const priority = (heading: string) => {
    const text = searchText(heading)
    if (/\b(?:subtotal|ahorro|descuento|diferencia|impuestos?|iva)\b/.test(text)) return -1
    if (/\b(?:total|final)\b/.test(text) && /\b(?:mensual|mes)\b/.test(text)) return 3
    if (/\b(?:total|final)\b/.test(text)) return 2
    return 0
  }
  return columns.reduce<T | undefined>((best, column) =>
    !best || priority(column.heading) > priority(best.heading) ? column : best, undefined)
}

export function csvText(headings: string[], rows: string[][]) {
  const escape = (cell: string) => {
    const text = plainInline(cell, true)
    const safe = /^[\s]*[=+@-]/.test(text) && !/^-?\d+(?:[.,]\d+)?%?$/.test(text.trim()) ? "'" + text : text
    return '"' + safe.replaceAll('"', '""') + '"'
  }
  return '\uFEFF' + [headings, ...rows].map(row => row.map(escape).join(',')).join('\r\n')
}

export function safeLink(value: string) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : undefined
  } catch { return undefined }
}
