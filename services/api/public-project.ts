import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { Firestore } from '@google-cloud/firestore'
import { z } from 'zod'
import type { ProjectChecks } from './browser.ts'
import { htmlDigest } from './canvas.ts'
import { firebaseSite } from './firebase-hosting.ts'
import { Problem, type Mission } from './mission.ts'

type Target = { site: string; origin: string }
const actionInput = z.enum(['publish', 'withdraw', 'restore'])
type Action = z.infer<typeof actionInput>
const requestInput = z.object({ action: actionInput }).strict()
const decisionInput = z.object({ id: z.uuid(), choice: z.enum(['approve', 'reject']) }).strict()
type Revision = { mission: string; goal: string; version: number; sha256: string; checks: ProjectChecks }
type Live = Revision & { hostingVersion: string; verified: boolean }
type Card = { id: string; mission: string; action: Action; revision: Revision; replaces: Live | null; destination: Target; expiresAt: number; state: 'pending' | 'approved' }
type Site = { current: Live | null; previous: Live | null; card: Card | null; result?: 'verified' | 'unverified' | 'uncertain' | 'invalid' }
type Hosting = { publish(html: string): Promise<string>; rollback(version: string): Promise<void>; withdraw(): Promise<void> }
const empty: Site = { current: null, previous: null, card: null }

export interface PublicationStore {
  read(site: string): Promise<Site>
  change<T>(site: string, mission: string, update: (state: Site, mission: Mission | undefined) => { state?: Site; value: T }): Promise<T>
}

export class FirestorePublications implements PublicationStore {
  private db: Firestore
  constructor(project: string) { this.db = new Firestore({ projectId: project, databaseId: 'nexo' }) }
  private doc(site: string) { return this.db.collection('nexo_public_sites_v1').doc(site) }
  async read(site: string) { return (await this.doc(site).get()).data() as Site | undefined ?? empty }
  change<T>(site: string, mission: string, update: (state: Site, mission: Mission | undefined) => { state?: Site; value: T }): Promise<T> {
    const doc = this.doc(site)
    const privateDoc = this.db.collection('nexo_missions_v1').doc(mission)
    return this.db.runTransaction(async tx => {
      const [siteDoc, missionDoc] = await tx.getAll(doc, privateDoc)
      const result = update(siteDoc.data() as Site | undefined ?? empty, missionDoc.data() as Mission | undefined)
      if (result.state) tx.set(doc, result.state)
      return result.value
    })
  }
}

export function publicProjectTarget(flag: string | undefined, site: string | undefined): Target | undefined {
  if (flag !== 'true') return undefined
  const name = firebaseSite.parse(site)
  return { site: name, origin: 'https://' + name + '.web.app' }
}

function active(mission: Mission | undefined): Revision {
  const release = mission?.projectRelease
  const revision = release?.revisions.find(item => item.version === release.active)
  if (!mission || !revision) throw new Problem(404, 'No hay una versión privada verificada.')
  const { version, sha256, checks } = revision
  return { mission: mission.id, goal: mission.goal, version, sha256, checks }
}

const label = ({ mission, goal, version, sha256 }: Revision) => ({ mission, goal, version, sha256 })
const brief = ({ revision, replaces, ...card }: Card) => ({ ...card, revision: label(revision), replaces: replaces && label(replaces) })

export class PublicProjects {
  private store: PublicationStore
  private destination?: Target
  private loadPrivate: (mission: Mission) => Promise<string>
  private openPublic: (site: string) => Hosting
  private verify: (destination: Target, revision: Revision | null) => Promise<void>
  private clock: () => number
  constructor(store: PublicationStore, destination: Target | undefined, loadPrivate: (mission: Mission) => Promise<string>,
    openPublic: (site: string) => Hosting, verify: PublicProjects['verify'], clock = Date.now) {
    this.store = store
    this.destination = destination
    this.loadPrivate = loadPrivate
    this.openPublic = openPublic
    this.verify = verify
    this.clock = clock
  }

  async status(mission: Mission | undefined) {
    const destination = this.target()
    const revision = active(mission)
    const site = await this.store.read(destination.site)
    const owner = site.current?.mission ?? site.previous?.mission
    return { destination, revision: label(revision), current: site.current && { ...label(site.current), verified: site.current.verified },
      canWithdraw: site.current?.mission === revision.mission, canRestore: owner === revision.mission && !!site.previous,
      busy: !!this.pending(site), result: site.result ?? null }
  }

  async attention() {
    if (!this.destination) return null
    const card = this.pending(await this.store.read(this.destination.site))
    return card?.state === 'pending' ? brief(card) : null
  }

  async request(id: string, input: unknown) {
    const destination = this.target()
    const { action } = requestInput.parse(input)
    const cardId = randomUUID()
    return this.store.change(destination.site, id, (site, mission) => {
      if (site.result === 'uncertain') throw new Problem(409, 'Comprueba el último release de Hosting antes de continuar.')
      if (this.pending(site)) throw new Problem(409, 'Ya hay una decisión pendiente o una publicación en curso para este sitio.')
      const owner = site.current?.mission ?? site.previous?.mission
      const revision = action === 'publish' ? active(mission)
        : owner === id ? action === 'withdraw' ? site.current : site.previous : null
      if (!revision) throw new Problem(409, 'No hay una publicación de este proyecto para esa operación.')
      const card: Card = { id: cardId, mission: id, action, revision, destination, replaces: site.current,
        expiresAt: this.clock() + 86_400_000, state: 'pending' }
      return { state: { ...site, card }, value: brief(card) }
    })
  }

  async decide(id: string, input: unknown) {
    const destination = this.target()
    const { id: cardId, choice } = decisionInput.parse(input)
    const claimed = await this.store.change(destination.site, id, (site, mission) => {
      const card = this.pending(site)
      if (card?.id !== cardId || card.mission !== id || card.state !== 'pending' ||
        card.destination.origin !== destination.origin || card.destination.site !== destination.site) {
        throw new Problem(409, 'La tarjeta cambió, caducó o ya fue utilizada.')
      }
      if (choice === 'reject') return { state: { ...site, card: null }, value: null }
      if (card.action === 'publish') {
        const revision = active(mission)
        if (revision.version !== card.revision.version || revision.sha256 !== card.revision.sha256) {
          throw new Problem(409, 'Cambió la versión privada activa. Rechaza la tarjeta y solicita otra.')
        }
      }
      return { state: { ...site, card: { ...card, state: 'approved' } }, value: { site, card, mission } }
    })
    if (!claimed) return { result: 'rejected' }
    const { card, site, mission } = claimed
    let html: string | undefined
    if (card.action === 'publish') {
      try {
        html = await this.loadPrivate(mission!)
        if (htmlDigest(html) !== card.revision.sha256) throw Error()
      } catch {
        await this.finish(destination, id, cardId, { ...site, result: 'invalid' })
        throw new Problem(409, 'El HTML privado no coincide con la versión aprobada o no está disponible.')
      }
    }
    let current: Live | null = null
    try {
      const hosting = this.openPublic(destination.site)
      if (card.action === 'publish') current = { ...card.revision, hostingVersion: await hosting.publish(html!), verified: false }
      else if (card.action === 'restore') {
        const previous = site.previous!
        await hosting.rollback(previous.hostingVersion)
        current = { ...previous, verified: false }
      } else await hosting.withdraw()
    } catch {
      await this.finish(destination, id, cardId, { ...site, result: 'uncertain' })
      throw new Problem(502, 'Hosting no confirmó el release. No se repetirá automáticamente.')
    }
    let verified = false
    try { await this.verify(destination, current); verified = true } catch { /* El release existe aunque la comprobación falle. */ }
    const result = verified ? 'verified' : 'unverified'
    await this.finish(destination, id, cardId, { current: current && { ...current, verified }, previous: site.current, card: null, result })
    return { result }
  }

  private target() {
    if (!this.destination) throw new Problem(404, 'La publicación pública está desactivada.')
    return this.destination
  }

  private pending(site: Site) {
    return site.card && (site.card.state === 'approved' || site.card.expiresAt > this.clock()) ? site.card : null
  }

  private finish(destination: Target, id: string, cardId: string, site: Site) {
    return this.store.change(destination.site, id, current => {
      if (current.card?.id !== cardId || current.card.state !== 'approved') throw new Problem(409, 'La aprobación ya no está en ejecución.')
      return { state: { ...site, card: null }, value: undefined }
    })
  }
}

export async function verifyPublicRelease(destination: Target, revision: Revision | null,
  inspect: (html: string, checks: ProjectChecks) => Promise<boolean>, read = fetch,
  pause: (ms: number) => Promise<void> = delay) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const url = new URL('/', destination.origin)
    url.searchParams.set('nexo-retest', randomUUID())
    try {
      const response = await read(url, { redirect: 'error', signal: AbortSignal.timeout(5000) })
      if (!revision && response.status === 404) { await response.body?.cancel(); return }
      if (revision && response.status === 200 && response.body) {
        const chunks: Uint8Array[] = []
        let size = 0
        for await (const chunk of response.body) {
          size += chunk.length
          if (size > 600_000) throw Error()
          chunks.push(chunk)
        }
        const html = Buffer.concat(chunks).toString('utf8')
        if (htmlDigest(html) === revision.sha256) {
          if (!await inspect(html, revision.checks)) throw new Problem(502, 'La página pública no pasó las comprobaciones.')
          return
        }
      } else await response.body?.cancel()
    } catch (error) { if (error instanceof Problem) throw error }
    if (attempt < 4) await pause(1200)
  }
  throw new Problem(502, 'La URL pública no sirve la versión aprobada.')
}
