// P24 · Coste. Presupuesto por perfil (`BUDGET_CENTS`), OK con la cifra antes de empezar cuando la estimación pasa
// del umbral o del tope del perfil, nueva pregunta si la estimación se queda corta y pausa con resumen de lo gastado.
// Detrás de `budget.ok`: en sombra solo se calcula y se registra (`budget.plan`, `budget.actual`), con el tope de siempre.
import { budgetCap, formatCents, MODELS, planTeam, TEAM_QUALITY, type ModelId, type RoleOverrides, type TeamQuality } from '../../packages/contracts/src/router.ts'
import type { F1Mission, MissionBudgetPlan } from './runner-store.ts'

export { formatCents }

/** Plan de presupuesto de un encargo: estimación del equipo, tope del perfil y si hay que pedir OK antes de empezar. */
export function missionBudgetPlan(goal: string, mode: 'shadow' | 'on', available?: ModelId[], overrides?: RoleOverrides, quality: TeamQuality = 'auto'): MissionBudgetPlan {
  const team = planTeam(goal, { available, overrides, ...TEAM_QUALITY[quality].ctx })
  return { mode, estCents: team.estCents, profileCents: team.budgetCents, needsOk: team.needsBudgetOk, capCents: budgetCap(team),
    threads: team.threads.map(thread => ({ title: thread.title, estCents: thread.estCents })), asks: 0 }
}

/** Lo que se suma al tope en cada ampliación: media estimación si hubo OK (la cifra ya la conoce), o el tope del perfil. */
export function budgetStep(plan: MissionBudgetPlan) {
  return plan.needsOk ? Math.max(50, Math.ceil(plan.estCents / 2)) : plan.profileCents
}

/** Texto del OK previo: el reparto por fases y el tope que se aplicará. */
export function budgetStartText(plan: MissionBudgetPlan) {
  return ['Estimación por fases:', ...plan.threads.map(thread => '· ' + thread.title + ': ' + formatCents(thread.estCents)),
    '', 'Total estimado: ' + formatCents(plan.estCents) + '.',
    'Si me acerco a ' + formatCents(plan.capCents) + ' paro y te pregunto antes de seguir.'].join('\n')
}

/** Resumen de lo gastado para la pausa: total, tope, estimación y reparto por modelo. */
export function spendSummary(m: Pick<F1Mission, 'usage' | 'receipts'>, plan: MissionBudgetPlan) {
  const rows = Object.entries(m.receipts ?? {}).sort(([, a], [, b]) => b.costMicroCents - a.costMicroCents)
    .map(([model, r]) => '· ' + (MODELS[model as ModelId]?.label ?? model) + ': ' + formatCents(r.costMicroCents / 1e6) +
      ' (' + r.calls + (r.calls === 1 ? ' llamada)' : ' llamadas)'))
  return ['Gastado: ' + formatCents(m.usage.costCents) + ' de un tope de ' + formatCents(m.usage.budgetCents) + '.',
    'Estimación inicial: ' + formatCents(plan.estCents) + '.', ...(rows.length ? ['', 'Por modelo:', ...rows] : []),
    '', 'Lo hecho hasta ahora se conserva tanto si sigo como si paro.'].join('\n')
}
