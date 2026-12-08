import { threadRoutineDraft } from '../../../packages/contracts/src/routine-displays.ts'
import { z } from 'zod'
import { define, json } from './types.ts'

export const proposeRoutine = define(threadRoutineDraft.shape,
  'Crea una rutina reversible de horario o vigilancia cuando el usuario lo pida explícitamente. Usa cron para horas locales y watch para una URL pública; no inventes frecuencia ni origen, no programes gastos ni acciones externas con esta herramienta.',
  () => 'Preparando la rutina', async ({ createRoutine, store }, input, id) => {
    if (!createRoutine) return { error: true, text: 'La creación de rutinas no está disponible.' }
    const result = await createRoutine({ id, input })
    await store.emit({ type: 'thread.item', item: { kind: 'routine_card', id, routineId: result.routineId } })
    return json(result)
  })

// P17 · Lo que deja una ejecución de rutina en su estado: el plan (solo la primera vez o tras cambiar la instrucción),
// las mediciones (números, con su unidad) y el informe. Devuelve la comparación con la media de 7 días y la línea base,
// calculada en el servidor: usa esas cifras tal cual, no las recalcules.
export const routineRecord = define({
  plan: z.string().trim().min(1).max(4_000).optional(),
  measurements: z.array(z.object({ name: z.string().trim().min(1).max(60), value: z.number().finite(), unit: z.string().trim().max(12).optional() }).strict()).max(20).optional(),
  report: z.string().trim().min(1).max(4_000),
}, 'Guarda el resultado de esta ejecución de la rutina en su estado: report (el informe de hoy, breve), measurements (cada cifra medida, ' +
  'con nombre estable entre ejecuciones y unidad) y, solo si el contexto dice que la rutina aún no tiene plan, plan (los pasos concretos, ' +
  'fuentes y URL, qué medir y cómo presentar el informe, para que las siguientes ejecuciones lo repitan sin volver a planificar). ' +
  'Devuelve la comparación de cada medición con la media de 7 días y con la línea base: úsala en el informe y en el email.',
  ({ measurements }) => measurements?.length ? 'Guardando ' + measurements.length + ' mediciones de la rutina' : 'Guardando el informe de la rutina',
  async ({ routineRecord }, input) => {
    if (!routineRecord) return { error: true, text: 'Esta misión no es una ejecución de rutina con estado.' }
    const result = await routineRecord(input)
    return { ...json(result), ...(result.recorded ? {} : { error: true }) }
  })
