import type { Usage } from '../../packages/contracts/src/events.ts'
import { costOf, MODELS, type ModelId } from '../../packages/contracts/src/router.ts'

export type Tokens = {
  input_tokens?: number
  output_tokens?: number
  cache_read_input_tokens?: number
  cache_creation_input_tokens?: number
}

// Una sola tabla de precios: MODELS en packages/contracts/src/router.ts (P03).
// 'scripted' (pruebas sin red) se cobra como Opus para que los topes se ejerciten igual.
export function priceKey(model: string): ModelId | undefined {
  if (model === 'scripted') return 'claude-opus-5-5'
  return model in MODELS ? model as ModelId : undefined
}

export function costCentsOf(model: string, tokens: Tokens) {
  const key = priceKey(model)
  if (!key) throw new Error('No hay un precio configurado para el modelo.')
  const { input_tokens = 0, output_tokens = 0, cache_read_input_tokens = 0, cache_creation_input_tokens = 0 } = tokens
  return costOf(key, { input: input_tokens, output: output_tokens, cacheRead: cache_read_input_tokens, cacheWrite: cache_creation_input_tokens })
}

export function emptyUsage(budgetCents = 500): Usage {
  return { inputTokens: 0, outputTokens: 0, cachedTokens: 0, costCents: 0, budgetCents }
}

export function addUsage(current: Usage, model: string, tokens: Tokens, extraCents = 0): Usage {
  const { input_tokens = 0, output_tokens = 0, cache_read_input_tokens = 0, cache_creation_input_tokens = 0 } = tokens
  const cost = costCentsOf(model, tokens) + extraCents
  return {
    ...current, inputTokens: current.inputTokens + input_tokens + cache_creation_input_tokens + cache_read_input_tokens,
    outputTokens: current.outputTokens + output_tokens, cachedTokens: current.cachedTokens + cache_read_input_tokens,
    costCents: Math.round((current.costCents + cost) * 1_000_000) / 1_000_000,
  }
}
