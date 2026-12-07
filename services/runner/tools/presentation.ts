import { z } from 'zod'
import { canTransition, chooseDisplay, missionDisplays, missionTemplates } from '../../../packages/contracts/src/mission-display.ts'
import { parseOutput } from '../../../packages/contracts/src/outputs.ts'
import { define, json, text } from './types.ts'

const short = z.string().trim().min(1).max(240)

export const setDisplay = define({
  display: z.enum(missionDisplays), template: z.enum(missionTemplates).optional(), reason: short,
  plannedSteps: z.number().int().min(0).max(100), estimatedSeconds: z.number().int().min(0).max(2_592_000),
}, 'Antes de trabajar, estima los pasos y el tiempo y elige respuesta, línea viva, ficha o plan. Solo se puede subir de nivel.',
() => 'Preparando la misión', async ({ store }, { template, plannedSteps, estimatedSeconds }) => {
  const before = await store.mission()
  const display = chooseDisplay({ template, plannedSteps, estimatedSeconds })
  if (before.display && !canTransition(before.display, display) || before.template && before.template !== template)
    return json({ display: before.display, template: before.template })
  if (before.display !== display) {
    const selection = { display, estimatedSeconds, ...(template ? { template } : {}) }
    await store.emit({ type: 'mission.display', ...selection }, selection)
  }
  return json({ display, template })
})

export const lineUpdate = define({
  phrase: short.max(120), summary: short.optional(), done: z.boolean().default(false),
  steps: z.array(z.strictObject({ title: short, sub: short.optional() })).max(4).default([]),
}, 'Actualiza la línea viva para trabajo corto. Termínala con done y un resumen breve.',
() => 'Actualizando el progreso', async ({ store }, line) => {
  if ((await store.mission()).display !== 'line') return { error: true, text: 'La misión no usa una línea viva.' }
  await store.emit({ type: 'line.updated', line })
  return text('Progreso actualizado.')
})

export const suggest = define({ items: z.array(z.strictObject({
  label: short.max(60), prompt: z.string().trim().min(1).max(1000),
})).min(1).max(3) }, 'Ofrece hasta tres acciones pertinentes que el usuario puede enviar después del resultado.',
() => 'Preparando siguientes pasos', async ({ store }, { items }, id) => {
  await store.emit({ type: 'thread.item', item: { kind: 'suggestions', id, items } })
  return text('Sugerencias añadidas.')
})

export const show = define({ component: short, props: z.record(z.string(), z.unknown()) },
  'Muestra una tarjeta de salida estructurada en la conversación.', () => 'Preparando una tarjeta',
  async ({ store }, input, id) => {
    const output = parseOutput(input)
    await store.emit({ type: 'thread.item', item: { ...output, kind: 'output', id, at: Date.now() } })
    return text('Tarjeta añadida.')
  })
