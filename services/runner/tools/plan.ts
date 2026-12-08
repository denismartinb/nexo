import { z } from 'zod'
import type { PlanStatus, PlanStep } from '../../../packages/contracts/src/events.ts'
import { define, json, text, type ToolContext } from './types.ts'

const short = z.string().trim().min(1).max(120)
const stepId = z.string().regex(/^[a-zA-Z0-9_-]{1,48}$/)
const state = z.enum(['pending', 'active', 'done', 'skipped', 'waiting_user', 'failed'])
const publish = (ctx: ToolContext, steps: PlanStep[], status?: PlanStatus) =>
  ctx.store.emit({ type: 'plan.updated', steps, ...(status ? { status } : {}) }, { plan: steps, ...(status ? { planStatus: status } : {}) })

export const plan = define({ steps: z.array(z.strictObject({
  id: z.string().trim().min(1).max(48), title: z.string().trim().min(1).max(120),
  state: z.enum(['pending', 'active', 'done', 'skipped']),
})).min(1).max(12) }, 'Publica o actualiza el plan visible de la misión.', () => 'Actualizando el plan',
async (ctx, { steps }) => {
  if ((await ctx.store.mission()).display === 'plan') return { error: true, text: 'Usa plan_set para el plan actual.' }
  if (new Set(steps.map(step => step.id)).size !== steps.length) return { text: 'Los pasos deben tener identificadores distintos.', error: true }
  await publish(ctx, steps)
  return text('Plan actualizado.')
})

export const planSet = define({
  status: z.enum(['proposed', 'running', 'done']),
  steps: z.array(z.strictObject({ id: stepId.optional(), title: short, sub: short.optional(),
    order: z.number().int().min(0).max(29), state: state.optional() })).min(1).max(8),
}, 'Crea o actualiza el plan visible. Conserva los identificadores. Propón antes de empezar si dura quince minutos o más.',
() => 'Preparando el plan', async (ctx, { status, steps }, toolId) => {
  const mission = await ctx.store.mission()
  if (mission.display !== 'plan') return { error: true, text: 'La misión no usa un plan.' }
  const approvalId = 'plan-start-' + ctx.missionId + '-' + toolId
  const confirmed = mission.planStatus === 'running' || mission.planStatus === 'done'
  const needsConfirmation = (mission.estimatedSeconds ?? 0) >= 900 && !confirmed
  status = needsConfirmation ? 'proposed' : status === 'proposed' ? 'running' : status
  const rows: PlanStep[] = steps.map(({ id, order, title, sub, state }) => {
    const previous = mission.plan?.find(step => id ? step.id === id : step.title === title)
    return { ...previous, id: id ?? previous?.id ?? 'step-' + order, title, ...(sub ? { sub } : {}), order,
      state: status === 'proposed' ? 'pending' : previous?.state === 'skipped' ? 'skipped' : state ?? previous?.state ?? 'pending' }
  }).sort((a, b) => a.order! - b.order!)
  if (new Set(rows.map(step => step.id)).size !== rows.length || new Set(steps.map(step => step.order)).size !== rows.length)
    return { error: true, text: 'Cada paso necesita un identificador y una posición distintos.' }
  await publish(ctx, rows, status)
  if (status === 'proposed') {
    const started = await ctx.ask(approvalId, { title: '¿Empezamos con este plan?', kind: 'decision',
      options: [{ id: 'start', label: 'Empezar', style: 'primary' }] })
    // P18: en una rutina desatendida el plan arranca sin esperar a nadie.
    if (started?.choice === 'start' && started.by === 'policy') {
      await publish(ctx, rows, 'running')
      return json({ status: 'running', steps: rows.map(({ id, title }) => ({ id, title })) })
    }
    return { ...json({ status, waiting: true }), waiting: true }
  }
  return json({ status, steps: rows.map(({ id, title }) => ({ id, title })) })
})

export const reportProgress = define({
  stepId, phrase: short, detail: z.string().trim().min(1).max(4000).optional(), state: state.optional(),
}, 'Actualiza la frase, el resultado o el estado de un paso existente.', () => 'Actualizando un paso',
async (ctx, { stepId, phrase, detail, state }) => {
  const mission = await ctx.store.mission(), step = mission.plan?.find(item => item.id === stepId)
  if (!mission.plan || !step || mission.display !== 'plan' || mission.planStatus !== 'running' || step.state === 'skipped')
    return { error: true, text: 'El paso no está activo en el plan.' }
  await publish(ctx, mission.plan.map(item => item === step
    ? { ...item, sub: phrase, ...(detail ? { detail } : {}), state: state ?? 'active' } : item), 'running')
  return text('Paso actualizado.')
})
