import type { Usage } from '../../packages/contracts/src/events.ts'

export type Tokens = {
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
}

const rates: Record<string, { input: number; output: number; read: number; write: number }> = {
  'claude-opus-5-5': { input: 5, output: 25, read: 0.5, write: 6.25 },
  'claude-sonnet-5-5': { input: 3, output: 15, read: 0.3, write: 3.75 },
  'claude-haiku-5-5': { input: 1, output: 5, read: 0.1, write: 1.25 },
  'gemini-2.5-flash': { input: 0.30, output: 2.50, read: 0.03, write: 0.30 },
  scripted: { input: 5, output: 25, read: 0.5, write: 6.25 },
}

export function emptyUsage(budgetCents = 500): Usage {
  return { inputTokens: 0, outputTokens: 0, cachedTokens: 0, costCents: 0, budgetCents }
}

export function addUsage(current: Usage, model: string, tokens: Tokens, extraCents = 0): Usage {
  const rate = rates[model]
  if (!rate) throw new Error('No hay un precio configurado para el modelo.')
  const { input_tokens = 0, output_tokens = 0, cache_read_input_tokens = 0, cache_creation_input_tokens = 0 } = tokens
  const cost = (input_tokens * rate.input + output_tokens * rate.output +
    cache_read_input_tokens * rate.read + cache_creation_input_tokens * rate.write) / 10_000 + extraCents
  return {
    ...current, inputTokens: current.inputTokens + input_tokens + cache_creation_input_tokens + cache_read_input_tokens,
    outputTokens: current.outputTokens + output_tokens, cachedTokens: current.cachedTokens + cache_read_input_tokens,
    costCents: Math.round((current.costCents + cost) * 1_000_000) / 1_000_000,
  }
}
