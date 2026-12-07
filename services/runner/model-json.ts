import { z } from 'zod'

/** Accept a complete JSON response, optionally wrapped in one Markdown code fence. */
export function parseModelJson(text: string): unknown {
  if (text.length > 250_000) throw new Error('La respuesta estructurada supera el límite.')
  const content = text.trim().replace(/^`{3}(?:json)?\s*([\s\S]*?)\s*`{3}$/i, '$1')
  return JSON.parse(content)
}

const problemList = z.array(z.string().min(1).max(1200)).max(20)

/** Normalize representations without discarding an issue or treating malformed output as success. */
export function parseReviewProblems(text: string): string[] {
  const value = parseModelJson(text)
  const list = Array.isArray(value) ? value :
    z.strictObject({ problems: z.array(z.unknown()).max(20) }).parse(value).problems
  return problemList.parse(list.map(item => {
    if (item && typeof item === 'object' && !Array.isArray(item) && Object.keys(item).length) return JSON.stringify(item)
    return item
  }))
}

/** Safe operator metadata only: never includes keys, values, paths or model text. */
export function modelJsonShape(text: string) {
  const kind = (value: unknown): string => value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value
  try {
    const value = parseModelJson(text)
    return { validJson: true, kind: kind(value),
      ...(Array.isArray(value) ? { count: value.length, itemTypes: [...new Set(value.map(kind))].sort() } : {}) }
  } catch { return { validJson: false } }
}
