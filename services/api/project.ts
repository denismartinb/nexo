import { z } from 'zod'
import { htmlDigest } from './canvas.ts'
import { Problem, type Mission } from './mission.ts'
import type { Model } from './model.ts'
import type { GcsSiteObjects } from './site-release.ts'
import { workspaceFiles, type Workspace } from './workspace.ts'

const snapshot = z.object({ files: workspaceFiles, html: z.string().min(1).max(350_000), logs: z.string().max(4000) }).strict()
export class ProjectProblem extends Problem {}

export class ProjectWorkspace {
  private workspace: Pick<Workspace, 'available' | 'run'>
  private objects?: Pick<GcsSiteObjects, 'put' | 'read'>
  constructor(workspace: Pick<Workspace, 'available' | 'run'>, objects?: Pick<GcsSiteObjects, 'put' | 'read'>) {
    this.workspace = workspace
    this.objects = objects
  }
  get available() { return this.workspace.available && !!this.objects }
  private path(id: string, digest: string) { return 'workspaces/' + id + '/' + digest + '.json' }
  async build(mission: Mission, model: Model, design: string[], progress: (text: string) => void, repair?: string) {
    if (!this.available || !model.code) throw new ProjectProblem(403, 'El workspace de desarrollo no está habilitado.')
    progress('Preparando los archivos del proyecto.\n')
    const files = workspaceFiles.parse(await model.code(mission.goal, design, repair, AbortSignal.timeout(105_000)))
    const result = await this.workspace.run(files, progress).catch(error => {
      if (error instanceof Problem) throw new ProjectProblem(error.status, error.message)
      throw error
    })
    if (!result.ok) throw new ProjectProblem(422, 'Compilación o pruebas no válidas: ' + result.logs.replace(/[\x00-\x1f\x7f]+/g, ' ').slice(0, 340))
    const document = JSON.stringify({ files, html: result.html, logs: result.logs })
    const digest = htmlDigest(document)
    const path = this.path(mission.id, digest)
    try { await this.objects!.put(path, document, 'application/json', '0') }
    catch (error) {
      if (!(error instanceof Problem) || error.status !== 409 || htmlDigest(await this.objects!.read(path)) !== digest) throw error
    }
    mission.projectBuild = { digest, at: Date.now() }
    return 'Compilación de React correcta en gVisor. Pruebas unitarias aprobadas. Workspace privado: ' + digest.slice(0, 12) + '.'
  }
  async read(mission: Mission) {
    if (!mission.projectBuild || !this.objects) throw new Problem(404, 'No hay una compilación del proyecto.')
    const { digest } = mission.projectBuild
    const document = await this.objects.read(this.path(mission.id, digest))
    if (htmlDigest(document) !== digest) throw new Problem(409, 'La compilación no coincide con el registro de la misión.')
    return snapshot.parse(JSON.parse(document))
  }
}
