import { z } from 'zod'
import { htmlDigest } from './canvas.ts'
import { event, Problem, terminal, type Mission } from './mission.ts'
import type { Store } from './store.ts'

const sha256 = z.string().regex(/^[a-f0-9]{64}$/)
const targetInput = z.object({
  bucket: z.string().regex(/^nexo-public-sites-[a-z0-9-]{1,42}$/),
  origin: z.url().refine(value => {
    const url = new URL(value)
    return url.protocol === 'https:' && value === url.origin && url.hostname.includes('.') &&
      !/^nexo-(?:api|callbacks)(?:[.-]|$)/.test(url.hostname)
  }),
}).strict()
type Target = z.infer<typeof targetInput>
const approvalInput = z.object({
  decision: z.literal('PUBLICAR EN INTERNET'), destination: targetInput, sha256, version: z.number().int().positive(),
}).strict()
type Data = {
  destination: Target; sha256: string; version: number; state: 'pending' | 'published' | 'uncertain'; generation: string
}
type Storage = { put(name: string, data: string, type: string, generation: string): Promise<string> }

export type PublicProjectRecord = Data

export function publicProjectTarget(flag: string | undefined, bucket: string | undefined, origin: string | undefined) {
  return flag === 'true' ? targetInput.parse({ bucket, origin }) : undefined
}

export class PublicProjects {
  private store: Pick<Store, 'read' | 'change'>
  private destination?: Target
  private loadPrivate: (mission: Mission) => Promise<string>
  private openPublic: (bucket: string) => Storage
  constructor(store: Pick<Store, 'read' | 'change'>, destination: Target | undefined,
    loadPrivate: (mission: Mission) => Promise<string>, openPublic: (bucket: string) => Storage) {
    this.store = store
    this.destination = destination
    this.loadPrivate = loadPrivate
    this.openPublic = openPublic
  }

  async status(id: string) {
    if (!this.destination) throw new Problem(404, 'La publicación pública está desactivada.')
    const mission = await this.store.read(id)
    const revision = mission?.projectRelease?.revisions.find(item => item.version === mission.projectRelease?.active)
    if (!mission || !revision) throw new Problem(404, 'No hay una versión privada verificada.')
    return { destination: this.destination, version: revision.version, sha256: revision.sha256, publication: mission.publicProject }
  }

  async approve(id: string, value: unknown) {
    const destination = this.destination
    if (!destination) throw new Problem(404, 'La publicación pública está desactivada.')
    const approval = approvalInput.parse(value)
    if (approval.destination.bucket !== destination.bucket || approval.destination.origin !== destination.origin) {
      throw new Problem(409, 'El destino no coincide con la aprobación.')
    }
    const active = (mission: Mission | undefined) => {
      const release = mission?.projectRelease
      const revision = release?.revisions.find(item => item.version === release.active)
      if (!mission || !terminal(mission) || revision?.sha256 !== approval.sha256 || revision.version !== approval.version) {
        throw new Problem(409, 'La versión privada activa no coincide con la aprobación pública.')
      }
      return mission
    }
    const html = await this.loadPrivate(active(await this.store.read(id)))
    if (htmlDigest(html) !== approval.sha256) throw new Problem(409, 'El HTML no coincide con la huella aprobada.')
    const record = await this.store.change(id, current => {
      const mission = active(current)
      const previous = mission.publicProject
      if (previous && previous.state !== 'published') throw new Problem(409, 'Verifica el resultado de la publicación anterior.')
      if (previous && (previous.destination.bucket !== destination.bucket || previous.destination.origin !== destination.origin)) {
        throw new Problem(409, 'El destino de la publicación anterior no coincide.')
      }
      const pending = { destination, sha256: approval.sha256, version: approval.version,
        state: 'pending', generation: previous?.generation ?? '0' } satisfies Data
      mission.publicProject = pending
      event(mission, 'project.publication_approved', approval.sha256)
      return { value: pending, mission }
    })
    const name = 'projects/' + id + '/index.html'
    let generation: string
    try { generation = await this.openPublic(destination.bucket).put(name, html, 'text/html; charset=utf-8', record.generation) }
    catch {
      await this.finish(id, record, 'uncertain', record.generation)
      throw new Problem(502, 'El destino no confirmó la publicación. No se reintentará automáticamente.')
    }
    await this.finish(id, record, 'published', generation)
    return { version: record.version, sha256: record.sha256, url: destination.origin + '/' + name }
  }

  private finish(id: string, approval: Data, state: 'published' | 'uncertain', generation: string) {
    return this.store.change(id, mission => {
      if (mission?.publicProject?.state !== 'pending' || mission.publicProject.sha256 !== approval.sha256) {
        throw new Problem(409, 'La operación de publicación ya no está pendiente.')
      }
      mission.publicProject = { ...approval, state, generation }
      event(mission, state === 'published' ? 'project.published' : 'project.publication_uncertain', approval.sha256)
      return { value: undefined, mission }
    })
  }
}
