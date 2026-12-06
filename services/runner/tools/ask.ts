import { z } from 'zod'
import { define, json } from './types.ts'

export const askUser = define({
  question: z.string().trim().min(1).max(240),
  answers: z.array(z.string().trim().min(1).max(100)).min(2).max(5),
}, 'Pide una decisión al usuario con una pregunta clara y opciones.', () => 'Pidiendo una decisión',
async ({ ask }, { question, answers }, id) => json((await ask(id, {
  kind: 'decision', title: question,
  options: answers.map((label, index) => ({ id: String(index + 1), label, style: index === 0 ? 'primary' : 'secondary' })),
})) ?? { waiting: true }))
