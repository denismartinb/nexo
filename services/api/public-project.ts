import { z } from 'zod'
import { htmlDigest } from './canvas.ts'
import { firebaseSite } from './firebase-hosting.ts'
import { event, Problem, terminal, type Mission } from './mission.ts'
import type { Store } from './store.ts'

const sha256 = z.string().regex(/^[a-f0-9]{64}$/)
const targetInput = z.object({
  site: firebaseSite, origin: z.url(),
}).strict().refine(value => value.origin === 'https://' + value.site + '.web.app')
type Target = z.infer<typeof targetInput>
const approvalInput = z.object({
  decision: z.enum(['PUBLICAR EN INTERNET', 'RESTAURAR PUBLICACIÓN']), destination: targetInput, sha256, version: z.number().int().positive(),
}).strict()
type Revision = { version: number; sha256: string; hostingVersion: string }
type Data = {
  destination: Target; sha256: string; version: number; state: 'pending' | 'published' | 'uncertain'; revisions: Revision[]
}
type Hosting = { publish(html: string): Promise<string>; rollback(version: string): Promise<void> }
type Destination = { project: string; target: Target }

export type PublicProjectRecord = Data

export function publicProjectTarget(flag: string | undefined, site: string | undefined, project: string | undefined): Destination | undefined {
  return flag === 'true' ? { project: sha256.parse(project), target: targetInput.parse({ site, origin: 'https://' + site + '.web.app' }) } : undefined
}

export class PublicProjects {
  private store: Pick<Store, 'read' | 'change'>
  private destination?: Destination
  private loadPrivate: (mission: Mission) => Promise<string>
  private openPublic: (site: string) => Hosting
  constructor(store: Pick<Store, 'read' | 'change'>, destination: Destination | undefined,
    loadPrivate: (mission: Mission) => Promise<string>, openPublic: (site: string) => Hosting) {
    this.store = store
    this.destination = destination
    this.loadPrivate = loadPrivate
    this.openPublic = openPublic
  }

  async status(id: string) {
    const destination = this.target(id)
    const mission = await this.store.read(id)
    const revision = mission?.projectRelease?.revisions.find(item => item.version === mission.projectRelease?.active)
    if (!mission || !revision) throw new Problem(404, 'No hay una versión privada verificada.')
    return { destination, version: revision.version, sha256: revision.sha256, publication: mission.publicProject }
  }

  async approve(id: string, value: unknown) {
    const destination = this.target(id)
    const approval = approvalInput.parse(value)
    if (approval.destination.site !== destination.site || approval.destination.origin !== destination.origin) {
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
    const rollback = approval.decision === 'RESTAURAR PUBLICACIÓN'
    const html = rollback ? undefined : await this.loadPrivate(active(await this.store.read(id)))
    if (html !== undefined && htmlDigest(html) !== approval.sha256) throw new Problem(409, 'El HTML no coincide con la huella aprobada.')
    const record = await this.store.change(id, current => {
      const mission = rollback ? current : active(current)
      if (!mission || !terminal(mission)) throw new Problem(409, 'El proyecto no está listo para publicación.')
      const previous = mission.publicProject
      if (previous && previous.state !== 'published') throw new Problem(409, 'Verifica el resultado de la publicación anterior.')
      if (previous && (previous.destination.site !== destination.site || previous.destination.origin !== destination.origin)) {
        throw new Problem(409, 'El destino de la publicación anterior no coincide.')
      }
      const revisions = previous?.revisions ?? []
      const selected = revisions.find(item => item.version === approval.version && item.sha256 === approval.sha256)
      if (rollback && (!selected || previous?.version === approval.version)) throw new Problem(409, 'No existe una versión pública anterior con esa huella.')
      const pending = { destination, sha256: approval.sha256, version: approval.version, state: 'pending', revisions } satisfies Data
      mission.publicProject = pending
      event(mission, 'project.publication_approved', approval.sha256)
      return { value: { pending, selected }, mission }
    })
    const { pending, selected } = record
    let revision: Revision
    try {
      const hosting = this.openPublic(destination.site)
      if (html === undefined && selected) {
        await hosting.rollback(selected.hostingVersion)
        revision = selected
      } else if (html !== undefined) {
        revision = { version: pending.version, sha256: pending.sha256, hostingVersion: await hosting.publish(html) }
      } else throw Error('No hay versión pública anterior.')
    } catch {
      await this.finish(id, pending, undefined, rollback)
      throw new Problem(502, 'El destino no confirmó la publicación. No se reintentará automáticamente.')
    }
    await this.finish(id, pending, revision, rollback)
    return { version: pending.version, sha256: pending.sha256, url: destination.origin + '/' }
  }

  private target(id: string) {
    if (!this.destination || this.destination.project !== id) throw new Problem(404, 'La publicación pública está desactivada para este proyecto.')
    return this.destination.target
  }

  private finish(id: string, approval: Data, revision: Revision | undefined, rollback: boolean) {
    return this.store.change(id, mission => {
      if (mission?.publicProject?.state !== 'pending' || mission.publicProject.sha256 !== approval.sha256) {
        throw new Problem(409, 'La operación de publicación ya no está pendiente.')
      }
      const revisions = revision ? [...approval.revisions.filter(item => item.version !== revision.version), revision] : approval.revisions
      mission.publicProject = { ...approval, state: revision ? 'published' : 'uncertain', revisions }
      event(mission, revision ? rollback ? 'project.publication_rollback' : 'project.published' : 'project.publication_uncertain', approval.sha256)
      return { value: undefined, mission }
    })
  }
}
