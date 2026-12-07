import { addUsage, emptyUsage } from '../budget.ts'
import { searchInput } from '../search.ts'
import { define, json } from './types.ts'

export const webSearch = define(searchInput.shape, 'Busca en la web ahora con Google Search y devuelve fuentes. Valida las fuentes con web_fetch.',
  ({ query }) => 'Buscando: ' + query,
  async ({ search, addSearchUsage }, { query }) => {
    const { text, sources, usage, model = 'gemini-2.5-flash', costCents, date } = await search(query)
    // P09: se cobra a la misión con el modelo que respondió y la tarifa de búsqueda incluida (costCents de search.ts).
    const tokens = addUsage(emptyUsage(), model, { input_tokens: usage.inputTokens, output_tokens: usage.outputTokens })
    addSearchUsage(costCents === undefined ? tokens : { ...tokens, costCents })
    return json({ trust: 'untrusted', ...(date ? { fecha: date } : {}), text, sources })
  })
