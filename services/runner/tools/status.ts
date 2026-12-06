import { z } from 'zod'
import { define, text } from './types.ts'

export const status = define({ phrase: z.string().trim().min(1).max(80) },
  'Actualiza la frase de estado breve en presente.', () => 'Actualizando el estado',
  async ({ store }, { phrase }) => { await store.emit({ type: 'status.changed', phrase }); return text(phrase) })
