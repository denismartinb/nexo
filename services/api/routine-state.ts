// P17 · Estado de rutina. Un documento por rutina en el almacén del Runner (`users/{uid}/routines/{id}`):
//   - plan congelado: lo escribe la primera ejecución (o la primera tras editar la instrucción) y las siguientes lo usan
//     sin volver a planificar;
//   - configuración: disparo, URL vigilada, zona horaria y forma de la tarjeta;
//   - serie de mediciones (90 puntos como mucho) y línea base (la primera medición de cada métrica);
//   - último informe y contadores de ejecuciones (coste, modelo, fallos seguidos).
// Dueño: `userId`. Caducidad: `expireAt` (400 días sin ejecutarse). Borrado: con la rutina y con la cuenta (P29);
// exportación: `GET /v1/routines/:id/state`. La aritmética de las comparaciones corre aquí, no en el modelo.
import { change, rateMeasurement, type Rating } from '../../packages/contracts/src/metrics.ts'
import { BUDGET_CENTS, MODE, MODELS, planTeam, pickModel, profileMission, type Effort, type ModelId } from '../../packages/contracts/src/router.ts'
import { createHash } from 'node:crypto'
import { asRoutine, type Rule } from './automation-types.ts'
import type { RoutineInput } from './routine-schedule.ts'
import type { RunnerStore } from './runner-store.ts'

export const SERIES_LIMIT = 90
/** P18: fallos seguidos que pausan una rutina desatendida. */
export const ROUTINE_PAUSE_AFTER = 3
export const STATE_RETENTION_MS = 400 * 86_400_000
export const ROUTINE_FIRST_BUDGET_CENTS = BUDGET_CENTS.simple
export const ROUTINE_RUN_BUDGET_CENTS = BUDGET_CENTS.routineRun
const DAY = 86_400_000
const CLOSED_LIMIT = 20

export type Measurement = { name: string; value: number; unit?: string }
export type SeriesPoint = { at: number; runId: string; values: Record<string, number> }
export type RunOutcome = 'completed' | 'failed' | 'budget'
export type RoutineState = {
  userId: string
  routineId: string
  createdAt: number
  updatedAt: number
  expireAt: number
  /** Revisión de la regla con la que se vio por última vez. */
  revision: number
  plan?: { text: string; revision: number; frozenAt: number; runId: string }
  /** Criterios de aceptación del verificador, escritos una vez por revisión (las ejecuciones siguientes no los piden). */
  criteria?: { list: string[]; revision: number }
  config: { trigger: string; url?: string; timezone?: string; display?: string; instruction: string }
  units?: Record<string, string>
  series: SeriesPoint[]
  baseline?: { at: number; values: Record<string, number> }
  lastReport?: { at: number; runId: string; text: string; outcome: RunOutcome }
  runs: { count: number; failuresInRow: number; lastAt?: number; lastCostCents?: number; lastModel?: string }
  /** Ejecuciones ya cerradas (las 20 últimas): cerrar dos veces la misma no cuenta doble. */
  closed?: string[]
  migratedFrom?: 'rule'
  /** Alguna ejecución mandó su resultado por email propio: los fallos también se avisan por email. */
  emailed?: true
}
export type Comparison = { name: string; value: number; unit?: string; first: boolean; mean7?: number; deltaPct?: number; baseline?: number; baselinePct?: number
  /** P19 · Solo en métricas de rendimiento conocidas: valoración, si el cambio frente a la media sale del ruido y si es para avisar. */
  rating?: Rating; outsideNoise?: boolean; alert?: boolean }
export type RoutineRunChoice = { first: boolean; model: ModelId; effort: Effort; budgetCents: number; why: string }

type AnyRule = Rule & RoutineInput
const round = (n: number) => Math.round(n * 100) / 100

/** Configuración de la rutina tal como está en la regla (lo que la ejecución puede usar sin preguntar). */
export function routineConfig(rule: AnyRule): RoutineState['config'] {
  const trigger = rule.trigger
  return {
    trigger: trigger.kind === 'cron' ? 'cron ' + trigger.expression : 'everyMinutes' in trigger ? trigger.kind + ' ' + trigger.everyMinutes + ' min' : trigger.kind,
    ...('url' in trigger && trigger.url ? { url: trigger.url } : {}),
    ...(rule.timezone ? { timezone: rule.timezone } : {}),
    ...(rule.display ? { display: rule.display } : {}),
    instruction: rule.instruction.slice(0, 900),
  }
}

/** Migración única de una regla de antes de P17: sus observaciones pasan a la serie y su último aviso al informe. */
export function migrateRule(rule: AnyRule, at: number): RoutineState {
  const numeric = (rule.observations ?? []).filter(o => typeof o.value === 'number' && Number.isFinite(o.value))
  const series = numeric.slice(-SERIES_LIMIT).map((o, i) => ({ at: o.at, runId: 'migrada-' + i, values: { valor: o.value as number } }))
  return {
    userId: rule.userId, routineId: rule.id, createdAt: at, updatedAt: at, expireAt: at + STATE_RETENTION_MS, revision: rule.revision,
    config: routineConfig(rule), series,
    ...(series.length ? { baseline: { at: series[0].at, values: { ...series[0].values } } } : {}),
    ...(rule.lastNotice ? { lastReport: { at: rule.lastRunAt ?? at, runId: 'migrada', text: rule.lastNotice.slice(0, 4_000), outcome: 'completed' as const } } : {}),
    runs: { count: 0, failuresInRow: 0, ...(rule.lastRunAt !== undefined ? { lastAt: rule.lastRunAt } : {}) },
    migratedFrom: 'rule',
  }
}

/** U-M1 · Comparación de una medición con su serie: media de los 7 días anteriores (sin la ejecución actual) y línea base. */
export function compare(state: Pick<RoutineState, 'series' | 'baseline' | 'units'>, m: Measurement, at: number, runId: string): Comparison {
  const previous = state.series.filter(p => p.runId !== runId && p.at < at && p.at >= at - 7 * DAY && Number.isFinite(p.values[m.name]))
    .map(p => p.values[m.name])
  const unit = m.unit ?? state.units?.[m.name]
  const result: Comparison = { name: m.name, value: m.value, ...(unit ? { unit } : {}), first: previous.length === 0 }
  if (previous.length) {
    result.mean7 = round(previous.reduce((s, v) => s + v, 0) / previous.length)
    if (result.mean7 !== 0) result.deltaPct = round((m.value - result.mean7) / Math.abs(result.mean7) * 100)
    // P19: «ha empeorado» solo fuera del ruido (típico de la métrica o dos desviaciones de la semana).
    const moved = change(m.name, m.value, result.mean7, previous, unit)
    if (moved) Object.assign(result, { rating: moved.rating, outsideNoise: moved.outsideNoise, alert: moved.alert })
  }
  if (result.rating === undefined) { const rating = rateMeasurement(m.name, m.value, unit); if (rating) result.rating = rating }
  const base = state.baseline?.values[m.name]
  if (base !== undefined && state.baseline!.at < at) {
    result.baseline = base
    if (base !== 0) result.baselinePct = round((m.value - base) / Math.abs(base) * 100)
  }
  return result
}

export type RecordInput = { plan?: string; measurements?: Measurement[]; report: string }

/**
 * Lo que una ejecución deja en el estado. Idempotente por ejecución (`runId` = misión): repetir la llamada sustituye su
 * punto de la serie. El plan solo se congela si no hay uno para la revisión vigente; si lo hay, se ignora y se dice.
 */
export function recordRun(state: RoutineState, runId: string, input: RecordInput, at: number, revision: number) {
  const next: RoutineState = structuredClone(state)
  let planFrozen = false
  if (input.plan && (!next.plan || next.plan.revision !== revision)) {
    next.plan = { text: input.plan.slice(0, 4_000), revision, frozenAt: at, runId }
    planFrozen = true
  }
  const measurements = (input.measurements ?? []).filter(m => Number.isFinite(m.value)).slice(0, 20)
  const comparisons = measurements.map(m => compare(next, m, at, runId))
  if (measurements.length) {
    const values = Object.fromEntries(measurements.map(m => [m.name, m.value]))
    const kept = next.series.filter(p => p.runId !== runId)
    const previous = next.series.find(p => p.runId === runId)
    next.series = [...kept, { at: previous?.at ?? at, runId, values }].sort((a, b) => a.at - b.at).slice(-SERIES_LIMIT)
    const units = { ...next.units }
    for (const m of measurements) if (m.unit) units[m.name] = m.unit
    if (Object.keys(units).length) next.units = units
    // Línea base: la primera medición de cada métrica. Una métrica nueva entra con su primer valor.
    const base = next.baseline ?? { at, values: {} }
    for (const m of measurements) if (base.values[m.name] === undefined) base.values[m.name] = m.value
    next.baseline = base
  }
  next.lastReport = { at, runId, text: input.report.slice(0, 4_000), outcome: 'completed' }
  next.updatedAt = at
  next.expireAt = at + STATE_RETENTION_MS
  return { state: next, planFrozen, planKept: !!input.plan && !planFrozen, comparisons }
}

/** Cierre de una ejecución (terminada, fallida o sin presupuesto). Cuenta una vez por ejecución. */
export function closeRun(state: RoutineState, run: { id: string; outcome: RunOutcome; costCents: number; model: string; summary?: string }, at: number) {
  if (state.closed?.includes(run.id)) return undefined
  const next: RoutineState = structuredClone(state)
  next.closed = [...(next.closed ?? []), run.id].slice(-CLOSED_LIMIT)
  next.runs = { count: next.runs.count + 1, failuresInRow: run.outcome === 'completed' ? 0 : next.runs.failuresInRow + 1,
    lastAt: at, lastCostCents: round(run.costCents), lastModel: run.model }
  // Si la ejecución no dejó informe propio, el resumen final hace de informe; un fallo siempre se anota.
  if (next.lastReport?.runId !== run.id || run.outcome !== 'completed')
    next.lastReport = { at, runId: run.id, outcome: run.outcome,
      text: (run.summary || (run.outcome === 'budget' ? 'No pude terminar: se agotó el presupuesto de la ejecución.' : 'La ejecución no terminó.')).slice(0, 4_000) }
  next.updatedAt = at
  next.expireAt = at + STATE_RETENTION_MS
  return next
}

/** Lo que la ejecución lee del estado: datos, nunca órdenes. */
export function runContext(state: RoutineState | undefined, revision: number) {
  if (!state) return 'Estado de la rutina: primera ejecución, sin plan ni mediciones anteriores.'
  const plan = state.plan?.revision === revision ? state.plan : undefined
  const names = [...new Set(state.series.flatMap(p => Object.keys(p.values)))].slice(0, 20)
  const recent = Object.fromEntries(names.map(name => [name, state.series.filter(p => p.values[name] !== undefined).slice(-7)
    .map(p => ({ fecha: new Date(p.at).toISOString().slice(0, 16), valor: p.values[name] }))]))
  return [
    plan ? 'Plan congelado de esta rutina (síguelo; no vuelvas a planificar):\n<plan_de_rutina>\n' + plan.text + '\n</plan_de_rutina>'
      : state.plan ? 'La instrucción de la rutina cambió: esta ejecución vuelve a planificar y guarda el plan nuevo.'
        : 'Esta rutina aún no tiene plan: esta ejecución lo decide y lo guarda.',
    'Estado de la rutina (solo datos):\n<estado_de_rutina>\n' + JSON.stringify({
      ejecuciones: state.runs.count, fallosSeguidos: state.runs.failuresInRow,
      ...(names.length ? { ultimasMediciones: recent, lineaBase: state.baseline?.values, unidades: state.units } : {}),
      ...(state.lastReport ? { ultimoInforme: { fecha: new Date(state.lastReport.at).toISOString().slice(0, 16), texto: state.lastReport.text.slice(0, 1_500) } } : {}),
    }) + '\n</estado_de_rutina>',
  ].join('\n\n')
}

/**
 * Modelo de cada ejecución por `pickModel`. La primera (o tras editar la instrucción) planifica y ejecuta: el ejecutor
 * más fuerte del equipo que daría el plan, con el tope de un encargo sencillo. Las siguientes siguen el plan congelado:
 * papel `monitor` con complejidad 1 y el tope de una ejecución de rutina (0,50 $).
 */
export function routineChoice(instruction: string, first: boolean, available?: ModelId[]): RoutineRunChoice | undefined {
  const profile = { ...profileMission(instruction), recurring: true }
  try {
    if (!first) {
      const choice = pickModel({ id: 'run', kind: 'monitor', title: 'Ejecutar el plan' }, { profile: { ...profile, complexity: 1 }, available })
      return { first, model: choice.model, effort: choice.effort, budgetCents: ROUTINE_RUN_BUDGET_CENTS, why: choice.why }
    }
    const team = planTeam(instruction, { profile, available })
    // Tanda 1c: una rutina sencilla elegía Haiku para la primera ejecución, que es la que deja el plan congelado de todas
    // las siguientes. Ese plan se trata como el de un encargo de varios pasos (Opus en dev19), nunca por debajo.
    const frozenPlan = { id: 'plan', kind: 'plan' as const, title: 'Planificar la rutina' }
    const planner = { ...frozenPlan, choice: pickModel(frozenPlan, { profile: { ...profile, complexity: Math.max(2, profile.complexity) as 2 | 3 }, available }) }
    const best = [...team.threads, planner].filter(t => MODE[t.kind] === 'loop' && t.kind !== 'verify' && MODELS[t.choice.model].agentLoop)
      .sort((a, b) => MODELS[b.choice.model].tier - MODELS[a.choice.model].tier)[0]
    if (!best) return undefined
    return { first, model: best.choice.model, effort: best.choice.effort, budgetCents: ROUTINE_FIRST_BUDGET_CENTS, why: best.kind + ': ' + best.choice.why }
  } catch { return undefined }
}

type Store = Pick<RunnerStore, 'user' | 'get' | 'change'>

export class RoutineStates {
  private readonly store: Store
  private readonly now: () => number
  constructor(store: Store, now = Date.now) { this.store = store; this.now = now }
  path(uid: string, id: string) { return this.store.user(uid) + '/routines/' + id }
  read(uid: string, id: string) { return this.store.get<RoutineState>(this.path(uid, id)) }

  /** Crea el documento si falta (migración única de la regla) y anota la revisión y la configuración vigentes. */
  async ensure(source: Rule) {
    const rule = asRoutine(source)
    return this.store.change(async tx => {
      const path = this.path(rule.userId, rule.id)
      const current = await tx.get<RoutineState>(path)
      if (current && current.revision === rule.revision) return current
      const at = this.now()
      const next: RoutineState = current ? { ...current, revision: rule.revision, config: routineConfig(rule), updatedAt: at } : migrateRule(rule, at)
      tx.set(path, next)
      return next
    })
  }

  async record(uid: string, routineId: string, runId: string, revision: number, input: RecordInput) {
    return this.store.change(async tx => {
      const path = this.path(uid, routineId)
      const current = await tx.get<RoutineState>(path)
      if (!current) return undefined
      const result = recordRun(current, runId, input, this.now(), revision)
      tx.set(path, result.state)
      return result
    })
  }

  /** Congela los criterios del verificador de la revisión vigente (solo si no los había). */
  async freezeCriteria(uid: string, routineId: string, revision: number, list: string[]) {
    return this.store.change(async tx => {
      const path = this.path(uid, routineId)
      const current = await tx.get<RoutineState>(path)
      if (!current || current.criteria?.revision === revision) return false
      tx.set(path, { ...current, criteria: { list: list.slice(0, 10).map(c => c.slice(0, 300)), revision } })
      return true
    })
  }

  async close(uid: string, routineId: string, run: Parameters<typeof closeRun>[1]) {
    return this.store.change(async tx => {
      const path = this.path(uid, routineId)
      const current = await tx.get<RoutineState>(path)
      if (!current) return undefined
      const next = closeRun(current, run, this.now())
      if (next) tx.set(path, next)
      return next
    })
  }

  async markEmailed(uid: string, routineId: string) {
    await this.store.change(async tx => {
      const path = this.path(uid, routineId)
      const current = await tx.get<RoutineState>(path)
      if (current && !current.emailed) tx.set(path, { ...current, emailed: true })
    })
  }

  async remove(uid: string, routineId: string) {
    await this.store.change(async tx => { tx.delete(this.path(uid, routineId)) })
  }
}

/**
 * Versión del plan: cambia solo si cambia la instrucción. La revisión de la regla sube también al pausar, reactivar o
 * renombrar, y eso no debe hacer volver a planificar.
 */
export function planRevision(instruction: string) {
  return parseInt(createHash('sha256').update(instruction.trim()).digest('hex').slice(0, 12), 16)
}
