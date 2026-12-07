/** Accept a complete JSON response, optionally wrapped in one Markdown code fence. */
export function parseModelJson(text: string): unknown {
  if (text.length > 250_000) throw new Error('La respuesta estructurada supera el límite.')
  const content = text.trim().replace(/^`{3}(?:json)?\s*([\s\S]*?)\s*`{3}$/i, '$1')
  return JSON.parse(content)
}
