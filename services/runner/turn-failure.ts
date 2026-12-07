import type { Tokens } from './budget.ts'

export type TurnFailureCode = 'SDK_BUDGET' | 'SDK_TURNS' | 'SDK_EXECUTION' | 'SDK_API' | 'SDK_TRANSPORT' | 'SDK_ABORTED' | 'SDK_INCOMPLETE'

// Solo estos contadores y códigos cruzan el límite de errores del SDK, nunca su texto.
const counters = ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens'] as const
export function tokenCounters(value: unknown): Tokens {
  const result: Tokens = {}
  if (!value || typeof value !== 'object') return result
  for (const key of counters) {
    const count = (value as Record<string, unknown>)[key]
    if (typeof count === 'number' && Number.isFinite(count) && count >= 0) result[key] = count
  }
  return result
}

export class TurnUsage {
  private readonly messages = new Map<string, Tokens>()
  observe(id: string, value: unknown) {
    const previous = this.messages.get(id) ?? {}, next = tokenCounters(value)
    for (const key of counters) next[key] = Math.max(previous[key] ?? 0, next[key] ?? 0)
    this.messages.set(id, next)
  }
  total(): Tokens {
    const total: Tokens = {}
    for (const message of this.messages.values()) for (const key of counters) total[key] = (total[key] ?? 0) + (message[key] ?? 0)
    return total
  }
}

export class AgentTurnFailure extends Error {
  readonly usage: Tokens
  readonly code: TurnFailureCode
  readonly model: string
  constructor(code: TurnFailureCode, model: string, usage: unknown) {
    super('El modelo no completó el turno.')
    this.code = code
    this.model = model
    this.usage = tokenCounters(usage)
  }
}
