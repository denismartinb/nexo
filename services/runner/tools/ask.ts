import { z } from 'zod'
import { define, json } from './types.ts'

export const askUser = define({
  question: z.string().trim().min(1).max(240),
  answers: z.array(z.string().trim().min(1).max(100)).min(2).max(5),
  stepId: z.string().regex(/^[A-Za-z0-9_-]{1,48}$/).optional(),
}, 'Pide una decisión al usuario con una pregunta clara y opciones.', () => 'Pidiendo una decisión',
async ({ ask }, { question, answers, stepId }, id) => {
  const resolution = await ask(id, {
    kind: 'decision', title: question,
    ...(stepId ? { stepId } : {}),
    options: answers.map((label, index) => ({ id: String(index + 1), label, style: index === 0 ? 'primary' : 'secondary' })),
  })
  return resolution ? json(resolution) : { ...json({ waiting: true }), waiting: true }
})
