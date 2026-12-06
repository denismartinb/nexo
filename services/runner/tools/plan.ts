import { z } from 'zod'
import { define, text } from './types.ts'

export const plan = define({ steps: z.array(z.strictObject({
  id: z.string().trim().min(1).max(48), title: z.string().trim().min(1).max(120),
  state: z.enum(['pending', 'active', 'done', 'skipped']),
})).min(1).max(12) }, 'Publica o actualiza el plan visible de la misión.', () => 'Actualizando el plan',
async ({ store }, { steps }) => {
  if (new Set(steps.map(step => step.id)).size !== steps.length) return { text: 'Los pasos deben tener identificadores distintos.', error: true }
  await store.emit({ type: 'plan.updated', steps })
  return text('Plan actualizado.')
})
