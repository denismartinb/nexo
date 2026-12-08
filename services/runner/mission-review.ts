import { z } from 'zod'
import type { Artifact } from '../../packages/contracts/src/events.ts'
import type { Block } from './delivery-model.ts'
import { parseModelJson } from './model-json.ts'
import { inputMediaType } from './input-media.ts'

// Tanda 1b: un motivo de más de 300 caracteres invalidaba el veredicto entero y contaba como rechazo. Ahora se recorta.
const verdict = z.object({ ok: z.boolean(), reason: z.string().trim().min(1).transform(reason => reason.slice(0, 600)) })
export async function reviewMission(goal: string, result: string, artifacts: Pick<Artifact, 'kind' | 'title'>[],
  files: { name: string; data: string }[],
  ask: (content: Block[]) => Promise<string>) {
  const images = files.flatMap((file): Block[] => {
    const media_type = inputMediaType(file)
    if (!media_type || media_type === 'application/pdf') return []
    return [{ type: 'text', text: file.name },
      { type: 'image', source: { type: 'base64', media_type, data: file.data } }]
  })
  const text = await ask([{ type: 'text', text: JSON.stringify({ goal, result, artifacts }) }, ...images])
  try { return verdict.parse(parseModelJson(text)) }
  catch {
    // Ilegible sigue siendo «no aprobado», pero queda dicho por qué (vacío, sin JSON u otra forma) en el registro.
    console.info(JSON.stringify({ event: 'delivery.review_unreadable', chars: text.length, shape: text.trim() ? text.trim().slice(0, 1) === '{' ? 'json' : 'texto' : 'vacío' }))
    return { ok: false, reason: 'No se pudo verificar el resultado.' }
  }
}
