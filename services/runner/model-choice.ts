// P06 · Qué modelo atiende cada llamada del agente. Decisión pura, probada aparte (model-choice.test.ts).
//
// Hoy (bandera `broker.multi` apagada) el broker ignora el modelo que pide el SDK y usa siempre el de la misión.
// Con la bandera:
//   · shadow: sigue usando el de la misión, pero registra qué habría usado (`broker.choice`).
//   · on:     usa el modelo pedido si es de la lista permitida Y está disponible en el entorno (`allowed`, de la sonda
//             de P04); si no, el de la misión. Nunca uno que no esté en la lista: el SDK no elige fuera de ella.
import { MODELS, type Effort, type ModelId } from '../../packages/contracts/src/router.ts'

/** Lista permitida del broker: los Claude con bucle de agente. Gemini va por el adaptador de llamada única (gemini.ts). */
export const BROKER_MODELS = (Object.keys(MODELS) as ModelId[]).filter(m => MODELS[m].family === 'claude' && MODELS[m].agentLoop)
export type BrokerModel = (typeof BROKER_MODELS)[number]
export type BrokerMode = 'off' | 'shadow' | 'on'
export type BrokerPolicy = { mode: BrokerMode; allowed: ModelId[] }

/** «claude-haiku-5-5-20261101», «claude-opus-5-5[1m]» → id del contrato; lo desconocido → undefined. */
export function normalizeModel(requested: unknown): BrokerModel | undefined {
  if (typeof requested !== 'string') return undefined
  const id = requested.trim().toLowerCase().replace(/\[[^\]]*\]$/, '').replace(/-\d{8}$/, '').replace(/@.*$/, '')
  return (BROKER_MODELS as string[]).includes(id) ? id as BrokerModel : undefined
}

export type ModelDecision = { model: BrokerModel; requested?: string; wanted?: BrokerModel; mode: BrokerMode; changed: boolean; reason: string }

export function chooseModel(requested: unknown, missionModel: string, policy?: BrokerPolicy): ModelDecision {
  const base = normalizeModel(missionModel)
  if (!base) throw new Error('Modelo de misión fuera de la lista permitida.')
  const mode = policy?.mode ?? 'off'
  const wanted = normalizeModel(requested)
  const req = typeof requested === 'string' ? requested.slice(0, 80) : undefined
  let candidate: BrokerModel = base, reason = 'el de la misión'
  if (wanted && wanted !== base) {
    if (policy?.allowed.includes(wanted)) { candidate = wanted; reason = 'el pedido, permitido y disponible' }
    else reason = 'el pedido no está disponible aquí'
  } else if (req && !wanted) reason = 'el pedido no está en la lista permitida'
  const model = mode === 'on' ? candidate : base
  return { model, requested: req, wanted, mode, changed: candidate !== base, reason }
}

/** Esfuerzo explícito en cada llamada: el pedido si el modelo lo admite; si no, el suyo por defecto del contrato. */
export function effortFor(model: BrokerModel, requested: unknown): Effort {
  return MODELS[model].efforts.includes(requested as Effort) ? requested as Effort : MODELS[model].defaultEffort
}
