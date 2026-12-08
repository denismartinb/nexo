import { readFile } from 'node:fs/promises'
import type { RunnerWorkspace } from './workspace.ts'
import { parseManifest } from '../projects/app-manifest.mjs'

export const projectSandboxLimits = {
  maxBytes: 50_000_000,
  buildTimeoutMs: 600_000,
  memory: '4Gi',
} as const

export const designPrompt = () => readFile(new URL('./prompts/design.md', import.meta.url), 'utf8')
/** P23 (`design.rubric`): guía de diseño propia que se suma a las instrucciones del proyecto con la bandera encendida. */
export const designGuide = () => readFile(new URL('./prompts/design-guide.md', import.meta.url), 'utf8')

type Screenshots = { desktop: string; mobile: string; desktopDark?: string; mobileDark?: string }
type BrowserAudit = {
  screenshots: Screenshots
  problems: string[]
  performance: number
  accessibility: number
  /** P23: rúbrica de diseño (`--design`), aparte para poder ir en sombra. */
  design?: { problems: string[]; screenshots: { desktopDark: string; mobileDark: string } }
}
type Review = (input: { round: number; screenshots: Screenshots; checklist: readonly string[] }) => Promise<string[]>

const checklist = ['alineación', 'desbordes', 'contraste', 'texto cortado', 'foco de teclado'] as const
/** P23 · Rúbrica de M2-b sobre capturas a 1440 y 390 px, en claro y en oscuro. */
export const DESIGN_CHECKLIST = [...checklist, 'jerarquía visual', 'espaciado consistente', 'tipografía del sistema',
  'objetivos táctiles de 44 px', 'estados vacíos', 'contraste AA en claro y en oscuro', 'sin logotipos, fuentes ni recursos de marcas reales'] as const

/** Tipo de cada problema de diseño (lo que va antes de «:»), para el registro en sombra sin texto de la app. */
export const designKinds = (problems: string[]) => [...new Set(problems.map(problem => problem.split(':')[0].trim().slice(0, 60)))]
const dependencyDirs = ['node_modules', '.git']
const outputDir = 'dist'

const measure = (scope: 'source' | 'build') => [
  'node -e',
  "'const fs = require(\"node:fs\");",
  'let size = 0;',
  'function scan(dir) { for (const item of fs.readdirSync(dir, { withFileTypes: true })) {',
  'if (item.isSymbolicLink()) throw Error(\"No se admiten enlaces simbólicos: \" + item.name);',
  'const path = dir + \"/\" + item.name;',
  'if (item.isDirectory()) scan(path); else if (item.isFile()) size += fs.statSync(path).size;',
  'else throw Error(\"Tipo de archivo no admitido: \" + item.name);',
  '} }',
  ...(scope === 'source' ? [
    'for (const item of fs.readdirSync(\".\", { withFileTypes: true })) {',
    `if (item.isDirectory() && ${JSON.stringify([...dependencyDirs, outputDir, '.nexo-audit'])}.includes(item.name)) continue;`,
    'if (item.isSymbolicLink()) throw Error(\"No se admiten enlaces simbólicos: \" + item.name);',
    'if (item.isDirectory()) scan(item.name); else if (item.isFile()) size += fs.statSync(item.name).size;',
    'else throw Error(\"Tipo de archivo no admitido: \" + item.name);',
    '}',
  ] : [
    `if (!fs.lstatSync(${JSON.stringify(outputDir)}).isDirectory()) throw Error(\"Build no válido\");`,
    `scan(${JSON.stringify(outputDir)});`,
  ]),
  `if (size > ${projectSandboxLimits.maxBytes}) throw Error(\"El proyecto supera 50 MB.\");'`,
].join(' ')

const assertCwd = (cwd: string) => {
  if (cwd !== '.' && !/^[\w-]+(?:\/[\w-]+)*$/.test(cwd)) throw new Error('Ruta de proyecto no válida.')
}

/** P22: el manifiesto de Nexo Data se valida con el mismo código que la publicación. Sin manifiesto, nada. */
export async function dataManifestProblems(workspace: Pick<RunnerWorkspace, 'readFile'>, cwd: string) {
  let raw: Buffer
  try { raw = await workspace.readFile(cwd + '/nexo-data.json') } catch { return [] }
  try { parseManifest(raw.toString('utf8')); return [] } catch (error) { return ['Datos: ' + (error as Error).message] }
}

export async function verifyProject(
  workspace: RunnerWorkspace,
  options: {
    cwd: string
    template: 'web' | 'static'
    title: string
    /** P21: auditoría con la política del sitio publicado y el recorrido `nexo-flow.json`. */
    app?: boolean
    /** P22: con Nexo Data, `nexo-data.json` (si existe) debe ser válido. */
    data?: boolean
    /** P23 (`design.rubric`): en sombra se mide y se registra; encendida, bloquea y la revisión usa la rúbrica. */
    design?: 'shadow' | 'on'
    review: Review
    auditScript?: string
    startRound?: number
    onRound?(round: number): void
    revise(input: { round: number; problems: string[]; screenshots?: Screenshots }): Promise<void | 'applied' | 'incomplete'>
  },
) {
  const { cwd, template, title, review, revise } = options
  const auditScript = options.auditScript ?? '/opt/nexo/project-verification/browser-audit.mjs'
  assertCwd(cwd)
  if (!/^\/(?:[\w.-]+\/)*[\w.-]+\.mjs$/.test(auditScript)) throw new Error('Ruta del verificador no válida.')
  const reports: BrowserAudit[] = []
  const firstRound = options.startRound ?? 1
  if (!Number.isSafeInteger(firstRound) || firstRound < 1 || firstRound > 3) throw new Error('No quedan rondas de verificación.')
  // A resumed SDK profile does not restore node_modules in a fresh Job. Restore
  // locked tools before asking a model to correct any application-level defects.
  if (template === 'web') {
    const dependencies = await workspace.exec('npm ci --ignore-scripts --no-audit --no-fund', { cwd, timeoutMs: projectSandboxLimits.buildTimeoutMs })
    if (dependencies.code !== 0 || dependencies.timedOut) throw new Error('No se pudieron preparar las dependencias verificadas del proyecto.')
  }
  for (let round = firstRound; round <= 3; round++) {
    options.onRound?.(round)
    const deadline = Date.now() + projectSandboxLimits.buildTimeoutMs
    const problems: string[] = []
    let screenshots: Screenshots | undefined
    async function step(id: string, cmd: string) {
      const remaining = deadline - Date.now()
      if (remaining <= 0) {
        problems.push(`${id}: se agotaron los 10 minutos del build.`)
        return
      }
      const result = await workspace.exec(cmd, { cwd, timeoutMs: remaining })
      if (result.code !== 0 || result.timedOut) {
        const logs = result.timedOut ? 'tiempo agotado' : (result.stderr + '\n' + result.stdout).trim().slice(0, 4000)
        problems.push(`${id}: ${logs || `exit ${result.code}`}`)
      }
      return result
    }

    await step('Tamaño de fuentes', measure('source'))
    if (options.data) problems.push(...await dataManifestProblems(workspace, cwd))
    if (!problems.length && template === 'web') {
      await step('Tipos', 'npm run typecheck')
      await step('Lint', 'npm run lint')
      const tests = await step('Pruebas', 'npm test -- --test-reporter=tap')
      if (tests?.code === 0 && !/^# pass [1-9]\d*$/m.test(tests.stdout)) problems.push('Pruebas: no pasó ninguna prueba.')
    }
    if (!problems.length) {
      await step('Build', template === 'web' ? 'npm run build' : 'rm -rf dist && mkdir dist && cp index.html dist/index.html')
    }
    if (!problems.length) await step('Tamaño del build', measure('build'))
    if (!problems.length) {
      const result = await step('Navegador', 'node ' + auditScript + ' dist' + (options.app ? ' --app' : '') + (options.design ? ' --design' : ''))
      if (result?.code === 0 && !result.timedOut) {
        let report: BrowserAudit
        try {
          report = JSON.parse(result.stdout)
          if (!Array.isArray(report.problems) || report.problems.some(item => typeof item !== 'string') ||
              !Number.isFinite(report.performance) || !Number.isFinite(report.accessibility) ||
              report.screenshots?.desktop !== '.nexo-audit/desktop.png' || report.screenshots?.mobile !== '.nexo-audit/mobile.png' ||
              (options.design && (!Array.isArray(report.design?.problems) || report.design.problems.some(item => typeof item !== 'string') ||
                report.design.screenshots?.desktopDark !== '.nexo-audit/desktop-dark.png' || report.design.screenshots?.mobileDark !== '.nexo-audit/mobile-dark.png'))) {
            throw new Error('Formato inválido')
          }
        } catch {
          throw new Error('El navegador no devolvió un informe válido.')
        }
        reports.push(report)
        screenshots = {
          desktop: cwd + '/' + report.screenshots.desktop,
          mobile: cwd + '/' + report.screenshots.mobile,
        }
        problems.push(...report.problems)
        if (report.performance < 80) problems.push(`Lighthouse rendimiento ${report.performance} < 80.`)
        if (report.accessibility < 90) problems.push(`Lighthouse accesibilidad ${report.accessibility} < 90.`)
        if (options.design === 'on' && report.design) {
          problems.push(...report.design.problems)
          screenshots = { ...screenshots, desktopDark: cwd + '/' + report.design.screenshots.desktopDark, mobileDark: cwd + '/' + report.design.screenshots.mobileDark }
          problems.push(...await review({ round, screenshots, checklist: DESIGN_CHECKLIST }))
        } else {
          if (options.design === 'shadow' && report.design) console.log(JSON.stringify({ event: 'design.shadow', round,
            count: report.design.problems.length, kinds: designKinds(report.design.problems) }))
          problems.push(...await review({ round, screenshots, checklist }))
        }
      }
    }
    if (!problems.length) {
      return { ok: true as const, reports, artifact: await workspace.uploadArtifact(cwd + '/' + outputDir, { kind: 'web', title }) }
    }
    if (round === 3) {
      // Private sandbox diagnostic, excluded from both publication and source checkpoints.
      await workspace.writeFile(cwd + '/.nexo-audit/verification.json', JSON.stringify({ round, reports, problems }))
      return { ok: false as const, reports, problems }
    }
    // Sin corrección aplicada no tiene sentido otra ronda a ciegas: el agente recibe los problemas reales.
    if (await revise({ round, problems, ...(screenshots ? { screenshots } : {}) }) === 'incomplete')
      return { ok: false as const, reports, problems, reason: 'revision_incomplete' as const }
  }
  throw new Error('Estado de verificación no alcanzable.')
}
