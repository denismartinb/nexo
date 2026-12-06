import { z } from 'zod'
import { event, Problem, type Mission } from './mission.ts'
import { parseModelJson, type Model } from './model.ts'

export const designProperties = z.object({
  background: z.string().regex(/^#[\da-f]{6}$/i),
  titleSize: z.number().int().min(18).max(48),
})
const poster = designProperties.extend({
  title: z.string().trim().min(1).max(64),
  subtitle: z.string().trim().max(100),
  action: z.string().trim().max(28),
}).strict()
export type Poster = z.infer<typeof poster>
export type DesignRevision = Poster & { version: number; at: number }

export async function composeDesign(model: Model, mission: Mission, request: string, previous?: DesignRevision) {
  if (!model.prompt) throw new Problem(503, 'Este modelo no puede preparar un diseño.')
  const signal = AbortSignal.timeout(40_000)
  const output = await model.prompt(
    'Devuelve solo el JSON de un cartel: title (máximo 64 caracteres), subtitle (máximo 100), action (máximo 28), background (#RRGGBB), titleSize (entero de 18 a 48). Sin HTML. Si hay diseño anterior conserva todo lo que la petición no cambie.',
    { goal: mission.goal, request, previous: previous ? poster.parse({ title: previous.title, subtitle: previous.subtitle,
      action: previous.action, background: previous.background, titleSize: previous.titleSize }) : undefined },
    true, undefined, signal, { missionId: mission.id, kind: 'step', signal },
  )
  try { return poster.parse(parseModelJson(output)) }
  catch { throw new Problem(502, 'No he podido preparar un cartel válido. Inténtalo de nuevo.') }
}

export function saveDesign(mission: Mission, expected: number, next: Poster) {
  const designs = mission.designs ?? []
  if ((designs.at(-1)?.version ?? 0) !== expected) throw new Problem(409, 'El diseño ha cambiado. Vuelve a intentarlo.')
  if (designs.length >= 100) throw new Problem(409, 'El diseño alcanzó el límite de versiones.')
  const revision = { ...next, version: expected + 1, at: Date.now() }
  mission.designs = [...designs, revision]
  event(mission, 'design.updated')
  return revision
}
