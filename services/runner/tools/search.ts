import { addUsage, emptyUsage } from '../budget.ts'
import { searchInput } from '../search.ts'
import { normalizeUrl } from '../extract/constraints.ts'
import { define, json } from './types.ts'

export const webSearch = define(searchInput.shape, 'Busca en la web ahora con Google Search y devuelve fuentes. Valida las fuentes con web_fetch.',
  ({ query }) => 'Buscando: ' + query,
  async ({ search, addSearchUsage, visited }, { query }) => {
    const { text, sources, usage, model = 'gemini-2.5-flash', costCents, date } = await search(query)
    // P09: se cobra a la misión con el modelo que respondió y la tarifa de búsqueda incluida (costCents de search.ts).
    const tokens = addUsage(emptyUsage(), model, { input_tokens: usage.inputTokens, output_tokens: usage.outputTokens })
    addSearchUsage(costCents === undefined ? tokens : { ...tokens, costCents })
    const at = Date.now()
    for (const source of sources ?? []) if (source?.url && !visited?.has(normalizeUrl(source.url))) visited?.set(normalizeUrl(source.url), { at, via: 'búsqueda' })
    return json({ trust: 'untrusted', ...(date ? { fecha: date } : {}), text, sources })
  })
