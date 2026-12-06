import { GoogleAuth } from 'google-auth-library'
import type { Firestore } from '@google-cloud/firestore'
import { z } from 'zod'
import { deliverableCsp, sharedDeliverablePath, type DeliverableDraft, type DeliverableKind, type DeliverableView } from '../../../apps/web/src/deliverable-contract.ts'
import { LocalRunnerWorkspace, type RunnerWorkspace } from '../workspace.ts'
import { exportTypes, formats, uploadDeliverable } from './convert.ts'
import { generateDeliverable, parseDeliverable, type DeliverableModel } from './model.ts'
import { artifactRef, ArtifactError, FirestoreDeliverables, gcsDeliverables, missing, type Version } from './storage.ts'

type Scope = { uid: string; missionId: string; launchSeq?: number }
type Generation = Scope & { kind: DeliverableKind; prompt: string; id?: string }
export const sharedArtifactsRoute = '/v1/shared/artifacts'
const ownerArtifactRoute = /^\/v1\/missions\/([a-zA-Z0-9_-]+)\/artifacts(?:\/([a-zA-Z0-9_-]+)(?:\/(versions|share|download))?)?$/
export const isDeliverableRoute = (pathname: string) => pathname === sharedArtifactsRoute || ownerArtifactRoute.test(pathname)
export const deliverableToolInput = z.object({
  kind: z.enum(['document', 'table', 'chart', 'slides']),
  prompt: z.string().trim().min(1).max(20_000),
  id: z.string().regex(/^[\w-]{1,128}$/).optional(),
}).strict()

export function deliverableService(options: {
  db: Firestore; usersCollection: string; shareCollection: string; bucket: string
  origin: string; auth?: GoogleAuth
}) {
  const store = new FirestoreDeliverables(options.db, options)
  const auth = options.auth ?? new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/devstorage.read_write'] })
  const objects = gcsDeliverables(options.bucket, async () => await auth.getAccessToken() ?? null)
  const origin = new URL(options.origin).origin
  const text = async (uri: string, format: string) => new TextDecoder().decode(await objects.read(uri, format))
  const draft = async (version: Version) => parseDeliverable(version.kind, await text(version.uri, 'json'))
  const headers = {
    'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
    'Content-Security-Policy': deliverableCsp + '; sandbox', 'X-Content-Type-Options': 'nosniff',
  }
  const json = (data: unknown, status = 200) => Response.json(data, { headers, status })
  async function generate(workspace: RunnerWorkspace, model: DeliverableModel, input: Generation) {
    await store.assertOwner(input)
    const previous = input.id ? await store.read(input, input.id) : undefined
    if (previous && previous.kind !== input.kind) throw new ArtifactError(409, 'No se puede cambiar el tipo de entregable.')
    const result = await generateDeliverable(model, input.kind, input.prompt, previous && await draft(previous))
    const upload = await uploadDeliverable(workspace, result)
    objects.prefix(upload.uri)
    return store.commit(input, {
      id: previous?.id ?? upload.artifactId, kind: result.kind, title: result.title, uri: upload.uri,
    }, previous?.version)
  }

  async function view(version: Version, shared = false): Promise<DeliverableView> {
    const { href, ...data } = artifactRef(version)
    const ref = { ...data, href: shared ? '' : href, exports: shared ? [] : [...formats[version.kind]] }
    if (version.kind === 'document' || version.kind === 'slides') return { ...ref, kind: version.kind, html: await text(version.uri, 'html') }
    const result: DeliverableDraft = await draft(version)
    if (result.kind === 'table') return { ...ref, kind: 'table', columns: result.columns, rows: result.rows }
    if (result.kind === 'chart') return { ...ref, kind: 'chart', chart: result.chart }
    throw missing()
  }

  async function handle(request: Request, uid?: string): Promise<Response | undefined> {
    const url = new URL(request.url)
    const shared = url.pathname === sharedArtifactsRoute
    const owner = ownerArtifactRoute.exec(url.pathname)
    if (!shared && !owner) return
    if (url.origin !== origin) return json({ error: 'Entregable inexistente.' }, 404)
    try {
      if (shared) {
        if (request.method !== 'GET') return json({ error: 'Solo lectura.' }, 405)
        const token = request.headers.get('authorization')?.match(/^Bearer ([a-zA-Z0-9_-]+)$/)?.[1] ?? ''
        return json(await view(await store.readShared(token), true))
      }
      if (!uid || !owner) return json({ error: 'Se requiere una sesión verificada.' }, 401)
      const [, missionId, id, action] = owner
      const scope = { uid, missionId }
      const raw = url.searchParams.get('version')
      const version = raw && /^[1-9][0-9]*$/.test(raw) ? Number(raw) : undefined
      if (raw !== null && (!version || !Number.isSafeInteger(version))) throw missing()
      if (action === 'share' && request.method === 'POST') {
        if (request.headers.get('origin') !== origin) return json({ error: 'Origen no permitido.' }, 403)
        if (version === undefined) return json({ error: 'Elige una versión.' }, 400)
        const token = await store.share(scope, id, version)
        return json({ url: origin + sharedDeliverablePath + '#' + token }, 201)
      }
      if (request.method !== 'GET' || action === 'share') return json({ error: 'Método no permitido.' }, 405)
      if (!id) return json(await store.list(scope))
      if (action === 'versions') return json(await store.versions(scope, id))
      const selected = await store.read(scope, id, version)
      if (action !== 'download') return json(await view(selected))
      const ext = url.searchParams.get('format') ?? ''
      if (!(formats[selected.kind] as readonly string[]).includes(ext)) throw missing()
      return new Response(await objects.read(selected.uri, ext), { headers: {
        ...headers, 'Content-Type': exportTypes[ext as keyof typeof exportTypes],
        'Content-Disposition': `attachment; filename="entregable-v${selected.version}.${ext}"`,
      } })
    } catch (error) {
      if (error instanceof ArtifactError) return json({ error: error.message }, error.status)
      return json({ error: 'No se pudo abrir el entregable.' }, 500)
    }
  }
  function bindTool(workspace: RunnerWorkspace, model: DeliverableModel, { uid, missionId, launchSeq }: Scope) {
    return (input: unknown) => generate(workspace, model, { ...deliverableToolInput.parse(input), uid, missionId, launchSeq })
  }
  return { generate, bindTool, handle, localWorkspace: (root?: string) => new LocalRunnerWorkspace({ root, uploader: objects.upload }) }
}
