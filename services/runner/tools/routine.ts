import { threadRoutineDraft } from '../../../packages/contracts/src/routine-displays.ts'
import { define, json } from './types.ts'

export const proposeRoutine = define(threadRoutineDraft.shape,
  'Crea una rutina reversible de horario o vigilancia cuando el usuario lo pida explícitamente. Usa cron para horas locales y watch para una URL pública; no inventes frecuencia ni origen, no programes gastos ni acciones externas con esta herramienta.',
  () => 'Preparando la rutina', async ({ createRoutine, store }, input, id) => {
    if (!createRoutine) return { error: true, text: 'La creación de rutinas no está disponible.' }
    const result = await createRoutine({ id, input })
    await store.emit({ type: 'thread.item', item: { kind: 'routine_card', id, routineId: result.routineId } })
    return json(result)
  })
