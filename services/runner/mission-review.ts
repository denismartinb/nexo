import { z } from 'zod'
import type { Artifact } from '../../packages/contracts/src/events.ts'
import type { Block } from './delivery-model.ts'
import { parseModelJson } from './model-json.ts'
import { inputMediaType } from './input-media.ts'

const verdict = z.object({ ok: z.boolean(), reason: z.string().trim().min(1).max(300) })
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
  catch { return { ok: false, reason: 'No se pudo verificar el resultado.' } }
}
