import { z } from 'zod'
import type { Block } from './delivery-model.ts'

const verdict = z.object({ ok: z.boolean() })
const mediaTypes = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' } as const
export async function reviewImages(goal: string, result: string, files: { name: string; data: string }[],
  ask: (content: Block[]) => Promise<string>) {
  const images = files.flatMap((file): Block[] => {
    const ext = file.name.split('.').at(-1)?.toLowerCase()
    if (!ext || !Object.hasOwn(mediaTypes, ext)) return []
    return [{ type: 'text', text: file.name },
      { type: 'image', source: { type: 'base64', media_type: mediaTypes[ext as keyof typeof mediaTypes], data: file.data } }]
  })
  if (!images.length) return true
  const text = await ask([{ type: 'text', text: JSON.stringify({ goal, result }) }, ...images])
  return verdict.parse(JSON.parse(text.trim().replace(/^```(?:json)?\s*|\s*```$/g, ''))).ok
}
