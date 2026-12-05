import { z } from 'zod'
import { htmlDigest } from './canvas.ts'
import { OutputLimit, Problem, type Mission } from './mission.ts'
import { ModelFormatError, type Model, type ProjectFile, type ProjectFileRequest } from './model.ts'
import type { GcsSiteObjects } from './site-release.ts'
import { workspaceFiles, workspacePath, type Workspace } from './workspace.ts'

const snapshot = z.object({ files: workspaceFiles, html: z.string().min(1).max(350_000), logs: z.string().max(4000) }).strict()
const manifest = z.array(z.object({ path: workspacePath.max(110), purpose: z.string().trim().min(1).max(300) }).strict())
  .min(2).max(6).refine(entries => {
    const paths = new Set(entries.map(entry => entry.path))
    return paths.size === entries.length && paths.has('src/App.jsx') && paths.has('test/app.test.js')
  })
const draft = z.object({ manifest, files: workspaceFiles }).strict().refine(value =>
  Object.keys(value.files).length === value.manifest.length && value.manifest.every(file => Object.hasOwn(value.files, file.path)))
const chunk = z.object({ code: z.string(), done: z.boolean() }).strict()
const maxFileBytes = 6500
export class ProjectProblem extends Problem {}

async function writeFile(ask: NonNullable<Model['projectFile']>, request: Omit<ProjectFileRequest, 'prefix' | 'maxChars'>, signal: AbortSignal) {
  let prefix = ''
  for (let parts = 0; parts < 16; parts++) {
    const remaining = maxFileBytes - Buffer.byteLength(JSON.stringify(prefix))
    if (remaining <= 0) break
    let maxChars = Math.min(2000, remaining)
    while (true) {
      try {
        const part = chunk.parse(await ask({ ...request, prefix, maxChars }, signal))
        if ((!part.done && part.code.length > maxChars) || Buffer.byteLength(JSON.stringify(prefix + part.code)) > maxFileBytes ||
          (!part.done && (!part.code.trim() || !part.code.endsWith('\n')))) {
          throw new ModelFormatError('El fragmento de código no respeta el límite o la continuación.')
        }
        prefix += part.code
        if (part.done && prefix.trim()) return prefix
        if (part.done) throw new ModelFormatError('El archivo generado está vacío.')
        break
      } catch (error) {
        if (!(error instanceof OutputLimit || error instanceof ModelFormatError || error instanceof z.ZodError) || maxChars <= 500) throw error
        maxChars = Math.max(500, Math.floor(maxChars / 2))
      }
    }
  }
  throw new ProjectProblem(422, 'El archivo ' + request.file.path + ' superó el límite de código. Divide su responsabilidad entre archivos.')
}

export class ProjectWorkspace {
  private workspace: Pick<Workspace, 'available' | 'run'>
  private objects?: Pick<GcsSiteObjects, 'put' | 'read'>
  constructor(workspace: Pick<Workspace, 'available' | 'run'>, objects?: Pick<GcsSiteObjects, 'put' | 'read'>) {
    this.workspace = workspace
    this.objects = objects
  }
  get available() { return this.workspace.available && !!this.objects }
  private path(id: string, digest: string) { return 'workspaces/' + id + '/' + digest + '.json' }
  private async prepare(mission: Mission, model: Model, design: string[], progress: (text: string) => void) {
    const signal = AbortSignal.timeout(125_000)
    let previous: z.infer<typeof draft> | undefined
    if (mission.projectDraft) {
      const stored = await this.objects!.read(this.path(mission.id, mission.projectDraft))
      if (htmlDigest(stored) !== mission.projectDraft) throw new ProjectProblem(409, 'El borrador no coincide con el registro de la misión.')
      previous = draft.parse(JSON.parse(stored))
      if (!mission.projectRepair) return previous.files
    }
    progress(previous ? 'Localizando los archivos que hay que corregir.\n' : 'Preparando el manifiesto de archivos.\n')
    const entries = previous?.manifest ?? manifest.parse(await model.projectManifest!(mission.goal, design, signal))
    const diagnostic = mission.projectRepair
    let pending: ProjectFile[] = entries
    if (previous && diagnostic) {
      const targets = z.array(workspacePath).min(1).max(entries.length).parse(await model.projectRepair!(entries, diagnostic, signal))
      if (targets.some(path => !Object.hasOwn(previous.files, path))) throw new ModelFormatError('La corrección indica un archivo fuera del manifiesto.')
      pending = entries.filter(file => targets.includes(file.path))
    }
    const files = { ...previous?.files }
    for (let i = 0; i < pending.length; i += 3) {
      const batch = await Promise.allSettled(pending.slice(i, i + 3).map(async file => {
        const source = await writeFile(model.projectFile!.bind(model), {
          goal: mission.goal, manifest: entries, design, file,
          ...(diagnostic ? { diagnostic, previous: previous?.files[file.path] } : {}),
        }, signal)
        progress('Archivo preparado: ' + file.path + '.\n')
        return [file.path, source] as const
      }))
      for (const item of batch) {
        if (item.status === 'rejected') throw item.reason
        files[item.value[0]] = item.value[1]
      }
    }
    const validated = draft.parse({ manifest: entries, files })
    mission.projectDraft = await this.save(mission.id, JSON.stringify(validated))
    delete mission.projectRepair
    return validated.files
  }
  async build(mission: Mission, model: Model, design: string[], progress: (text: string) => void) {
    if (!this.available || !model.projectManifest || !model.projectFile || !model.projectRepair) {
      throw new ProjectProblem(403, 'El workspace de desarrollo no está habilitado.')
    }
    const files = await this.prepare(mission, model, design, progress)
    const result = await this.workspace.run(files, progress).catch(error => {
      if (error instanceof Problem) throw new ProjectProblem(error.status, error.message)
      throw error
    })
    if (!result.ok) {
      const message = 'Compilación o pruebas no válidas: ' + result.logs.replace(/[\x00-\x1f\x7f]+/g, ' ').slice(0, 800)
      mission.projectRepair = message
      throw new ProjectProblem(422, message)
    }
    const document = JSON.stringify({ files, html: result.html, logs: result.logs })
    const digest = await this.save(mission.id, document)
    mission.projectBuild = { digest, at: Date.now() }
    return 'Compilación de React correcta en gVisor. Pruebas unitarias aprobadas. Workspace privado: ' + digest.slice(0, 12) + '.'
  }
  private async save(id: string, document: string) {
    const digest = htmlDigest(document)
    const path = this.path(id, digest)
    try { await this.objects!.put(path, document, 'application/json', '0') }
    catch (error) {
      if (!(error instanceof Problem) || error.status !== 409 || htmlDigest(await this.objects!.read(path)) !== digest) throw error
    }
    return digest
  }
  async read(mission: Mission) {
    if (!mission.projectBuild || !this.objects) throw new Problem(404, 'No hay una compilación del proyecto.')
    const { digest } = mission.projectBuild
    const document = await this.objects.read(this.path(mission.id, digest))
    if (htmlDigest(document) !== digest) throw new Problem(409, 'La compilación no coincide con el registro de la misión.')
    return snapshot.parse(JSON.parse(document))
  }
}
