import { z } from 'zod'
import { htmlDigest } from './canvas.ts'
import { Problem } from './mission.ts'
import { assertPublishable } from './publication-policy.ts'
import { releaseInput, type GcsSiteObjects } from './site-release.ts'

export const projectReleaseInput = releaseInput.extend({
  bucket: z.string().regex(/^nexo-(?:sites|artifacts)-[a-z0-9-]{1,48}$/),
  html: z.string().min(1).max(350_000),
  approved: z.literal(true),
}).strict()

type Objects = Pick<GcsSiteObjects, 'put' | 'read'>
type Check = (html: string) => Promise<{ ok: boolean }>

export async function releaseProject(enabled: boolean, input: unknown, open: (bucket: string) => Objects, verify: Check) {
  if (!enabled) throw new Problem(403, 'El despliegue privado de proyectos está desactivado.')
  const { mission, version, bucket, sha256, previousGeneration, html } = projectReleaseInput.parse(input)
  if (Buffer.byteLength(html) > 350_000 || htmlDigest(html) !== sha256) {
    throw new Problem(409, 'La compilación no coincide con la huella aprobada.')
  }
  assertPublishable(html)
  if (!(await verify(html)).ok) throw new Problem(422, 'La vista de proyecto no supera las comprobaciones previas.')
  const objects = open(bucket)
  const base = `projects/${mission}`
  const artifact = `${base}/revisions/${version}/${sha256}.html`
  try { await objects.put(artifact, html, 'text/html; charset=utf-8', '0') }
  catch (error) {
    if (!(error instanceof Problem && error.status === 409)) throw error
  }
  const deployed = await objects.read(artifact)
  if (htmlDigest(deployed) !== sha256) throw new Problem(409, 'La versión desplegada no coincide con la huella aprobada.')
  if (!(await verify(deployed)).ok) throw new Problem(422, 'La versión privada desplegada no supera la revalidación; no se activó.')
  const active = `${base}/active.json`
  const generation = await objects.put(active, JSON.stringify({ version, sha256, artifact }), 'application/json', previousGeneration)
  return { generation, uri: `gs://${bucket}/${active}` }
}
