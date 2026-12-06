import { z } from 'zod'
import { projectChecks } from './browser.ts'
import { htmlDigest } from './canvas.ts'
import { OutputLimit, Problem, type Mission } from './mission.ts'
import { ModelFormatError, parseModelJson, type Model, type ProjectFile, type ProjectFileRequest, type ProjectRepairRequest, type ProjectSplitRequest } from './model.ts'
import { projectFileEntry as entry, repairDiagnosis } from './project-repair-schema.ts'
import { testShape } from './project-test-shape.ts'
import type { GcsSiteObjects } from './site-release.ts'
import { workspaceFiles, workspacePath, type Workspace } from './workspace.ts'

const manifest = z.array(entry).min(2).max(12).refine(entries => {
    const paths = new Set(entries.map(entry => entry.path))
    return paths.size === entries.length && paths.has('src/App.jsx') && paths.has('test/app.test.js')
  })
const snapshot = z.object({ files: workspaceFiles, manifest: manifest.optional(), html: z.string().min(1).max(350_000), logs: z.string().max(4000) }).strict()
const draft = z.object({ manifest, files: z.record(workspacePath, z.string().min(1).max(18_000)),
  pending: z.array(workspacePath).max(12).optional() }).strict().refine(value => {
  const paths = new Set(value.manifest.map(file => file.path))
  const pending = new Set(value.pending)
  return Object.keys(value.files).every(path => paths.has(path)) && [...pending].every(path => paths.has(path)) &&
    [...paths].every(path => pending.has(path) || Object.hasOwn(value.files, path))
})
const chunk = z.object({ code: z.string(), done: z.boolean() })
const maxFileBytes = 6500
export class ProjectProblem extends Problem {}
export class ProjectRepairPending extends ProjectProblem {
  constructor(message: string) { super(422, message) }
}
export class ProjectDiagnosisPending extends ProjectRepairPending {}
class SplitFile extends Error {}
const testPath = 'test/app.test.js'
const treeHash = (files: Record<string, string>) => htmlDigest(JSON.stringify(Object.entries(files).sort(([a], [b]) => a.localeCompare(b))))

function checkedRepair(response: unknown, request: ProjectRepairRequest) {
  const plan = repairDiagnosis.parse(response)
  if (plan.paths.includes(testPath) && plan.cause !== 'expectation') {
    throw new ModelFormatError('El diagnóstico no justifica cambiar el archivo de pruebas.')
  }
  if (plan.paths.some(path => !Object.hasOwn(request.files, path))) {
    throw new ModelFormatError('La reparación seleccionó una ruta inexistente sin declararla como módulo nuevo.')
  }
  let revisedTest: string | undefined
  if (plan.testEdits) {
    if (plan.cause !== 'expectation' || !plan.paths.includes(testPath)) {
      throw new ModelFormatError('Los cambios puntuales del test requieren justificar la expectativa incorrecta.')
    }
    revisedTest = request.files[testPath]
    for (const edit of plan.testEdits) {
      const parts: string[] = revisedTest.split(edit.before)
      if (parts.length - 1 !== edit.occurrences) throw new ModelFormatError('La edición propuesta no coincide con el archivo de pruebas.')
      revisedTest = parts.join(edit.after)
    }
  }
  const additions = plan.add ?? []
  if (!plan.paths.length && !additions.length && !plan.checkEdits) throw new ModelFormatError('Indica al menos un cambio.')
  if (additions.length && request.strategy !== 'replan') throw new ModelFormatError('Solo una replanificación puede añadir módulos.')
  let revisedChecks: ProjectRepairRequest['browserChecks']
  if (plan.checkEdits) {
    if (request.failure !== 'preview' || plan.cause !== 'expectation' || !request.browserChecks || !request.browserEvidence) {
      throw new ModelFormatError('Solo pueden corregirse expectativas de navegador fallidas e incoherentes con el objetivo.')
    }
    revisedChecks = [...request.browserChecks]
    const edited = new Set<number>()
    for (const { index, replacement } of plan.checkEdits) {
      const previous = request.browserChecks[index]
      const evidence = request.browserEvidence[index]
      if (!previous || !evidence || evidence.ok || edited.has(index) ||
          (previous.kind === 'button') !== (replacement.kind === 'button') ||
          JSON.stringify(previous) === JSON.stringify(replacement)) {
        throw new ModelFormatError('Corrige solo comprobaciones fallidas, una vez por índice y sin cambiar de acción.')
      }
      revisedChecks[index] = replacement
      edited.add(index)
    }
    if (new Set(revisedChecks.map(check => JSON.stringify(check))).size !== revisedChecks.length)
      throw new ModelFormatError('La corrección duplica comprobaciones.')
    revisedChecks = projectChecks.parse(revisedChecks)
  }
  const entries = manifest.parse([...request.manifest, ...additions])
  return { entries, revisedTest, revisedChecks, instruction: plan.instruction, pending: [...entries.filter(file => plan.paths.includes(file.path)), ...additions] }
}

function unfence(code: string) {
  const blocks = [...code.matchAll(/^[ \t]*\x60{3,}(?:jsx?|javascript|css)?[ \t]*\r?\n([\s\S]*?)^[ \t]*\x60{3,}[ \t]*\r?$/gim)]
  return blocks.length === 1 ? blocks[0][1] : code
}

function readChunk(response: unknown) {
  if (typeof response !== 'string') return chunk.parse(response)
  try { return chunk.parse(parseModelJson(response)) } catch {}
  const start = /\{\s*"(?:code|done)"\s*:/.exec(response)
  if (start) {
    let quoted = false
    let depth = 0
    for (let i = start.index; i < response.length; i++) {
      const char = response[i]
      if (quoted && char === '\\') i++
      else if (char === '"') quoted = !quoted
      else if (!quoted && char === '{') depth++
      else if (!quoted && char === '}' && --depth === 0) return chunk.parse(parseModelJson(response.slice(start.index, i + 1)))
    }
  }
  const fenced = unfence(response)
  if (fenced !== response) return { code: fenced, done: true }
  throw new ModelFormatError('El modelo no devolvió un fragmento de código válido.')
}

function appendChunk(prefix: string, code: string) {
  for (let length = Math.min(prefix.length, code.length); length > 0; length--) {
    const head = code.slice(0, length)
    if ((head.trim().length >= 8 || head.includes('\n') && /\w/.test(head)) && prefix.endsWith(head)) {
      return prefix + code.slice(length)
    }
  }
  return prefix + (prefix && code && !/\s$/.test(prefix) && !/^\s/.test(code) ? '\n' : '') + code
}

async function writeFile(ask: NonNullable<Model['projectFile']>, request: Omit<ProjectFileRequest, 'prefix' | 'maxChars'>, signal: AbortSignal) {
  let prefix = ''
  for (let parts = 0; parts < 16; parts++) {
    const remaining = maxFileBytes - Buffer.byteLength(JSON.stringify(prefix))
    if (remaining <= 0) break
    let maxChars = Math.min(2000, remaining)
    for (let attempt = 0; ; attempt++) {
      try {
        const part = readChunk(await ask({ ...request, prefix, maxChars, ...(attempt ? { compact: true } : {}) }, signal))
        const next = appendChunk(prefix, unfence(part.code).replace(/\r\n/g, '\n'))
        if (Buffer.byteLength(JSON.stringify(next)) > maxFileBytes) throw new SplitFile()
        if (!part.done && next.trim() === prefix.trim()) throw new ModelFormatError('El fragmento no continúa el archivo.')
        prefix = next
        if (part.done && prefix.trim()) return prefix
        if (part.done) throw new ModelFormatError('El archivo generado está vacío.')
        break
      } catch (error) {
        if (error instanceof SplitFile && attempt) throw error
        if (!(error instanceof SplitFile || error instanceof OutputLimit || error instanceof ModelFormatError || error instanceof z.ZodError)) throw error
        if (attempt >= 2) throw new SplitFile()
        maxChars = Math.min(maxChars, Math.max(500, Math.floor(maxChars / 2)))
      }
    }
  }
  throw new SplitFile()
}

async function splitFile(ask: NonNullable<Model['projectSplit']>, request: ProjectSplitRequest, signal: AbortSignal) {
  for (const retry of [false, true]) {
    try {
      const response = await ask({ ...request, ...(retry ? { retry } : {}) }, signal)
      const pieces = z.array(entry).min(2).max(request.slots + 1).parse(typeof response === 'string' ? parseModelJson(response) : response)
      if (!pieces.some(piece => piece.path === request.file.path) || new Set(pieces.map(piece => piece.path)).size !== pieces.length ||
        pieces.some(piece => piece.path !== request.file.path && request.manifest.some(old => old.path === piece.path))) {
        throw new ModelFormatError('La división debe conservar la ruta original y añadir solo rutas nuevas.')
      }
      return pieces
    } catch (error) {
      if (retry || !(error instanceof ModelFormatError || error instanceof z.ZodError || error instanceof OutputLimit)) throw error
    }
  }
  throw new ModelFormatError('El modelo no devolvió una división válida.')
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
    const startingRevision = !mission.projectDraft ? mission.projectChange : undefined
    if (mission.projectDraft) {
      const stored = await this.objects!.read(this.path(mission.id, mission.projectDraft))
      if (htmlDigest(stored) !== mission.projectDraft) throw new ProjectProblem(409, 'El borrador no coincide con el registro de la misión.')
      previous = draft.parse(JSON.parse(stored))
      if (!mission.projectRepair && !previous.pending?.length) return { files: workspaceFiles.parse(previous.files), manifest: previous.manifest }
    } else if (startingRevision) {
      const base = await this.read({ ...mission, projectBuild: { digest: startingRevision.baseDigest, at: 0 } })
      previous = { files: base.files, manifest: base.manifest ?? manifest.parse(Object.keys(base.files).map(path => ({ path, purpose: path }))) }
    }
    progress(previous ? 'Localizando los archivos que hay que corregir.\n' : 'Preparando el manifiesto de archivos.\n')
    let entries = previous?.manifest ?? manifest.parse(await model.projectManifest!(mission.goal, design, signal))
    const diagnostic = mission.projectRepair
    const state = mission.projectRepairState
    let repair: ProjectFileRequest['repair']
    let revisedTest: string | undefined
    let revisedChecks: ProjectRepairRequest['browserChecks']
    let pending = previous?.pending ? entries.filter(file => previous.pending!.includes(file.path)) : entries
    if (previous && diagnostic) {
      const attempts = state?.attempts ?? 0
      const request: ProjectRepairRequest = {
        goal: mission.goal, design, manifest: entries, files: previous.files, diagnostic, failure: state?.failure ?? 'build',
        ...(mission.projectChange ? { change: mission.projectChange.text } : {}),
        strategy: attempts >= 3 || state?.repeated && state.lastStrategy === 'rewrite' ? 'replan' :
          attempts === 2 || state?.repeated ? 'rewrite' : 'patch',
        repeated: state?.repeated ?? false,
        ...(mission.projectTestFailures?.length ? { failingTests: mission.projectTestFailures } : {}),
        ...(state?.failure === 'preview' && mission.projectBrowserChecks && mission.projectBrowserEvidence
          ? { browserChecks: mission.projectBrowserChecks, browserEvidence: mission.projectBrowserEvidence } : {}),
      }
      progress('Estrategia de reparación: ' + ({ patch: 'cambio puntual', rewrite: 'reescritura del módulo', replan: 'replanificación de la parte afectada' })[request.strategy] + '.\n')
      let plan: ReturnType<typeof checkedRepair> | undefined
      for (let validation = 0; validation < 2; validation++) {
        try {
          plan = checkedRepair(await model.projectRepair!(request, signal), request)
          break
        } catch (error) {
          if (!(error instanceof z.ZodError || error instanceof ModelFormatError || error instanceof OutputLimit)) throw error
          const reason = error instanceof z.ZodError ? error.issues.slice(0, 4).map(issue =>
            issue.path.filter(key => typeof key === 'number' || ['paths', 'add', 'cause', 'instruction', 'testEdits', 'checkEdits', 'index', 'replacement', 'reason'].includes(String(key))).join('.') + ': ' + issue.code).join('; ')
            : error.message
          if (validation) throw new ProjectDiagnosisPending('La propuesta de reparación no cumple el esquema. ' + reason)
          request.schemaCorrection = 'Rechazada: ' + reason + '. Corrige esos campos y devuelve solo el objeto del esquema.'
        }
      }
      if (!plan) throw new ProjectDiagnosisPending('La propuesta de reparación no cumple el esquema.')
      const accepted = mission.projectRepairState ??= { attempts: 0, startedAt: Date.now(), hashes: [], repeated: false, failure: request.failure }
      accepted.attempts++
      accepted.lastStrategy = request.strategy
      accepted.repeated = false
      entries = plan.entries
      revisedTest = plan.revisedTest
      revisedChecks = plan.revisedChecks
      repair = { ...request, manifest: entries, instruction: plan.instruction }
      pending = plan.pending
    }
    const files = { ...previous?.files }
    try {
      while (pending.length) {
        const group = pending.slice(0, 3)
        const batch = await Promise.allSettled(group.map(async file => file.path === testPath && revisedTest !== undefined ? revisedTest : writeFile(model.projectFile!.bind(model), {
          goal: mission.goal, manifest: entries, design, file,
          ...(repair ? { repair, diagnostic, previous: previous?.files[file.path] } : {}),
        }, signal)))
        for (const [index, item] of batch.entries()) {
          if (item.status !== 'fulfilled') continue
          const file = group[index]
          files[file.path] = item.value
          pending = pending.filter(other => other.path !== file.path)
          progress('Archivo preparado: ' + file.path + '.\n')
        }
        for (const [index, item] of batch.entries()) {
          if (item.status !== 'rejected') continue
          if (!(item.reason instanceof SplitFile)) throw item.reason
          const file = group[index]
          const slots = Math.min(2, 12 - entries.length)
          if (!model.projectSplit || !slots || repair && file.path === testPath) throw new ProjectProblem(422, 'No se pudo dividir el archivo ' + file.path + ' dentro del límite del workspace.')
          progress('Dividiendo el archivo ' + file.path + ' en módulos más pequeños.\n')
          const pieces = await splitFile(model.projectSplit.bind(model), { manifest: entries, file, slots }, signal)
          entries = manifest.parse(entries.flatMap(old => old.path === file.path ? pieces : [old]))
          pending = [...pieces, ...pending.filter(old => old.path !== file.path)]
        }
      }
    } catch (error) {
      if (!repair) mission.projectDraft = await this.save(mission.id, JSON.stringify(draft.parse({ manifest: entries, files, pending: pending.map(file => file.path) })))
      throw error
    }
    const validated = workspaceFiles.parse(files)
    if (repair && previous) {
      const before = previous.files[testPath]
      const after = validated[testPath]
      if (after !== before) {
        const baseline = testShape(before)
        const revised = testShape(after)
        if (!revised.checks || !revised.cases || revised.checks < baseline.checks || revised.cases < baseline.cases || revised.disabled > baseline.disabled) {
          throw new ProjectRepairPending('Se rechazó una reparación que reducía o deshabilitaba pruebas o aserciones.')
        }
      }
      const digest = treeHash(validated)
      if (!revisedChecks && (digest === treeHash(previous.files) || state?.hashes.includes(digest))) {
        if (state) state.repeated = true
        throw new ProjectRepairPending('La reparación repitió una versión del código; se probará otro enfoque.')
      }
    }
    mission.projectDraft = await this.save(mission.id, JSON.stringify(draft.parse({ manifest: entries, files: validated })))
    if (startingRevision) delete mission.projectRepair
    if (revisedChecks) mission.projectBrowserChecks = revisedChecks
    return { files: validated, manifest: entries }
  }
  async build(mission: Mission, model: Model, design: string[], progress: (text: string) => void, startBuild?: () => Promise<void>) {
    if (!this.available || !model.projectManifest || !model.projectFile || !model.projectRepair) {
      throw new ProjectProblem(403, 'El workspace de desarrollo no está habilitado.')
    }
    const { files, manifest } = await this.prepare(mission, model, design, progress)
    await startBuild?.()
    const result = await this.workspace.run(files, progress).catch(error => {
      if (error instanceof Problem) throw new ProjectProblem(error.status, error.message)
      throw error
    })
    if (!result.ok) {
      const message = 'Compilación o pruebas no válidas: ' + result.logs.replace(/[\x00-\x1f\x7f]+/g, ' ').slice(0, 800)
      mission.projectRepair = result.logs
      if ('failures' in result && result.failures?.length) mission.projectTestFailures = result.failures
      else delete mission.projectTestFailures
      const state = mission.projectRepairState
      mission.projectRepairState = { attempts: state?.attempts ?? 0, startedAt: state?.startedAt ?? Date.now(),
        hashes: [...new Set([...(state?.hashes ?? []), treeHash(files)])], repeated: false, failure: 'build',
        ...(state?.lastStrategy ? { lastStrategy: state.lastStrategy } : {}) }
      throw new ProjectRepairPending(message)
    }
    const document = JSON.stringify({ files, manifest, html: result.html, logs: result.logs })
    const digest = await this.save(mission.id, document)
    mission.projectBuild = { digest, at: Date.now() }
    delete mission.projectRepair
    delete mission.projectTestFailures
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
