import { addUsage, emptyUsage } from '../budget.ts'
import { searchInput } from '../search.ts'
import { define, json } from './types.ts'

export const webSearch = define(searchInput.shape, 'Busca en la web ahora con Google Search y devuelve fuentes. Valida las fuentes con web_fetch.',
  ({ query }) => 'Buscando: ' + query,
  async ({ search, addSearchUsage }, { query }) => {
    const { text, sources, usage } = await search(query)
    addSearchUsage(addUsage(emptyUsage(), 'gemini-2.5-flash', { input_tokens: usage.inputTokens, output_tokens: usage.outputTokens }))
    return json({ trust: 'untrusted', text, sources })
  })
