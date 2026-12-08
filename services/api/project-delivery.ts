import { htmlDigest } from './canvas.ts'
import { projectChecks, type BrowserWorker, type ProjectChecks } from './browser.ts'
import { Problem, type Mission } from './mission.ts'
import type { Model } from './model.ts'
import { wantsLanguagePractice } from './mission-intent.ts'
import { ProjectProblem, type ProjectWorkspace } from './project.ts'
import { releaseProject } from './project-release.ts'
import type { GcsSiteObjects } from './site-release.ts'

export class ProjectPreviewFailure extends ProjectProblem {
  readonly diagnostic: string
  constructor(message: string, check?: ProjectChecks[number], index?: number) {
    super(422, message)
    this.diagnostic = check
      ? message + ' Primera comprobación fallida: ' + JSON.stringify({ index, ...check }) + '.'
      : message
  }
}

export class ProjectDelivery {
  private workspace: Pick<ProjectWorkspace, 'read'>
  private browser: Pick<BrowserWorker, 'inspectProject'>
  private storage: Pick<GcsSiteObjects, 'read' | 'put'>
  private bucket: string
  constructor(workspace: Pick<ProjectWorkspace, 'read'>, browser: Pick<BrowserWorker, 'inspectProject'>,
    storage: Pick<GcsSiteObjects, 'read' | 'put'>, bucket: string) {
    this.workspace = workspace
    this.browser = browser
    this.storage = storage
    this.bucket = bucket
  }
  private prefix(m: Mission) { return 'workspaces/' + m.id + '/delivery/' }
  async check(m: Mission, model: Model, signal?: AbortSignal) {
    if (!model.projectChecks || !m.projectBuild) throw new ProjectProblem(403, 'No hay una compilación lista para probar.')
    const { html, files } = await this.workspace.read(m)
    const practice = wantsLanguagePractice(m.goal)
    const checks = projectChecks.parse(await model.projectChecks(m.goal + (practice
      ? '\nIncluye una comprobación text inicial, dos pasos button (elegir respuesta y corregir, en ese orden) y luego new-text con la puntuación o corrección exacta que aparece solo después de corregir.'
      : ''), files, signal))
    if (practice && !checks.some((check, index) => check.kind === 'new-text' &&
      new Set(checks.slice(0, index).filter(previous => previous.kind === 'button').map(previous => previous.name)).size >= 2)) {
      throw new ProjectPreviewFailure('Falta comprobar que la persona puede responder y obtener la corrección y puntuación de sus ejercicios.')
    }
    const report = await this.browser.inspectProject(html, checks)
    if (report.mobileOverflow) {
      throw new ProjectPreviewFailure('La prueba de navegador detectó un desbordamiento horizontal de ' +
        report.mobileOverflow + ' px a 320 px de ancho. Ajusta el diseño al ancho disponible sin ocultar contenido.')
    }
    if (!report.ok || !report.jpeg || report.passed !== checks.length || report.denied || report.errors) {
      throw new ProjectPreviewFailure('La prueba de navegador no pasó: ' + report.passed + '/' + checks.length +
        ' comprobaciones, ' + report.errors + ' errores, ' + report.denied + ' solicitudes bloqueadas.',
        checks[report.passed], report.passed + 1)
    }
    const digest = m.projectBuild.digest
    await this.storage.put(this.prefix(m) + digest + '.jpeg.b64', report.jpeg, 'text/plain', '0').catch(error => {
      if (!(error instanceof Problem) || error.status !== 409) throw error
    })
    m.projectPreview = { digest, sha256: htmlDigest(html), checks, passed: report.passed, at: Date.now() }
    return 'Chromium aislado: ' + report.passed + ' comprobaciones aprobadas, sin errores ni solicitudes externas.'
  }
  async screenshot(m: Mission) {
    if (!m.projectPreview || m.projectPreview.digest !== m.projectBuild?.digest) throw new Problem(404, 'No hay captura verificada.')
    const jpeg = await this.storage.read(this.prefix(m) + m.projectPreview.digest + '.jpeg.b64')
    if (!/^[A-Za-z0-9+/]+=*$/.test(jpeg) || jpeg.length > 550_000) throw new Problem(502, 'La captura no es válida.')
    return Buffer.from(jpeg, 'base64')
  }
  async release(m: Mission, version?: number) {
    const preview = m.projectPreview
    const current = m.projectRelease
    const revisions = current?.revisions ?? []
    const previous = revisions.find(item => item.version === version)
    if (version !== undefined && !previous) throw new Problem(404, 'Revisión privada inexistente.')
    if (!previous && (!preview || preview.digest !== m.projectBuild?.digest)) throw new Problem(409, 'La compilación no está verificada.')
    const revision = previous ?? { ...preview!, version: revisions.length + 1 }
    if (!previous && revisions.length >= 12) throw new Problem(409, 'Se alcanzó el límite de versiones privadas.')
    const { html } = await this.workspace.read({ ...m, projectBuild: { digest: revision.digest, at: 0 } })
    const active = 'projects/' + m.id + '/active.json'
    const store = {
      put: (name: string, content: string, type: string, generation: string) => {
        if (name === active) {
          const next = String(Number(generation) + 1)
          m.projectRelease = { active: revision.version, generation: next, revisions: previous ? revisions :
            [...revisions, { version: revision.version, sha256: revision.sha256, digest: revision.digest, checks: revision.checks }] }
          return Promise.resolve(next)
        }
        return this.storage.put(this.prefix(m) + name, content, type, generation)
      },
      read: (name: string) => this.storage.read(this.prefix(m) + name),
    }
    await releaseProject(true, { mission: m.id, version: revision.version, bucket: this.bucket,
      sha256: revision.sha256, previousGeneration: current?.generation ?? '0', html, approved: true }, () => store,
    async body => {
      const report = await this.browser.inspectProject(body, revision.checks)
      return { ok: report.ok && !report.errors && !report.denied && report.passed === revision.checks.length }
    })
    return 'Versión privada v' + revision.version + ' activada y verificada tras la escritura. Sin publicación pública.'
  }
  async releasedHtml(m: Mission) {
    const revision = m.projectRelease?.revisions.find(item => item.version === m.projectRelease?.active)
    if (!revision) throw new Problem(404, 'No hay una versión privada activa.')
    const html = await this.storage.read(this.prefix(m) + 'projects/' + m.id + '/revisions/' + revision.version + '/' + revision.sha256 + '.html')
    if (htmlDigest(html) !== revision.sha256) throw new Problem(409, 'La versión privada no coincide con la huella aprobada.')
    return html
  }
}
