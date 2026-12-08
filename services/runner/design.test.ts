// P23 · Diseño: escáner de marcas, rúbrica del verificador en sombra (mide y registra) y encendida (bloquea, revisa con
// capturas en oscuro y la rúbrica completa) y la guía solo con la bandera.
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { brandProblemsIn, brandScan } from './templates/verification/design.mjs'
import { executeTool } from './tools/index.ts'
import type { ToolContext } from './tools/types.ts'
import { DESIGN_CHECKLIST, designGuide, designKinds, verifyProject } from './verify-project.ts'
import type { RunnerWorkspace } from './workspace.ts'

test('P23: el escáner impide fuentes, logotipo, recursos y nombres de marca, sin confundir los usos técnicos de la web', () => {
  const clean = [
    ['src/styles.css', 'body { font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif }'],
    ['index.html', '<link rel="apple-touch-icon" href="icon.png"><meta name="apple-mobile-web-app-capable" content="yes"><h1>Mis gastos</h1>'],
    ['src/App.tsx', '// Inspirado en los principios de Apple: claridad.\nconst isIOS = /iP(hone|ad)/.test(navigator.userAgent)\nexport const App = () => <h1>Gastos</h1>'],
    ['public/apple-touch-icon.png', undefined],
    ['src/city.ts', "export const city = 'New York'"],
  ] as const
  for (const [file, text] of clean) assert.deepEqual(brandProblemsIn(file, text), [], file)
  const dirty = [
    ['src/styles.css', '@font-face { font-family: "SF Pro Display"; src: url(./sf.woff2) }', /fuente «SF Pro Display»/],
    ['src/styles.css', 'h1 { font-family: "New York", serif }', /fuente «New York»/],
    ['src/App.tsx', 'export const Logo = () => <span></span>', /logotipo de Apple/],
    ['index.html', '<img src="https://www.apple.com/ac/logo.svg">', /apple\.com/],
    ['src/App.tsx', 'export const App = () => <p>Diseño estilo iPhone</p>', /menciona «iPhone»/],
    ['src/App.tsx', "const title = 'Gastos inspirados en Apple'", /menciona «Apple»/],
    ['public/icons/apple-logo.svg', undefined, /lleva el nombre de una marca/],
    ['public/fonts/SF-Pro-Text-Regular.woff2', undefined, /lleva el nombre de una marca/],
  ] as const
  for (const [file, text, expected] of dirty) assert.match(brandProblemsIn(file, text).join('\n'), expected, file + ': ' + text)
})

test('P23: el escáner recorre la fuente sin mirar dependencias ni el build', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nexo-brand-'))
  for (const dir of ['src', 'node_modules/x', 'dist']) await mkdir(join(root, dir), { recursive: true })
  await writeFile(join(root, 'src/App.tsx'), 'export const App = () => <p>Hecha para iOS</p>')
  await writeFile(join(root, 'node_modules/x/index.js'), 'module.exports = "Apple iOS"')
  await writeFile(join(root, 'dist/index.js'), '"iPhone"')
  await writeFile(join(root, 'package.json'), '{"description":"Apple"}')
  const problems = await brandScan(root)
  assert.equal(problems.length, 1)
  assert.match(problems[0], /src\/App\.tsx.*«iOS»/)
})

function workspace(designProblems: string[]) {
  const commands: string[] = []
  const runner: RunnerWorkspace = {
    async exec(cmd) {
      commands.push(cmd)
      const stdout = cmd.startsWith('node /opt/nexo/') ? JSON.stringify({
        screenshots: { desktop: '.nexo-audit/desktop.png', mobile: '.nexo-audit/mobile.png' }, problems: [], performance: 95, accessibility: 98,
        ...(cmd.includes('--design') ? { design: { problems: designProblems, screenshots: { desktopDark: '.nexo-audit/desktop-dark.png', mobileDark: '.nexo-audit/mobile-dark.png' } } } : {}),
      }) : cmd === 'npm test -- --test-reporter=tap' ? '# pass 1\n' : ''
      return { code: 0, stdout, stderr: '', timedOut: false }
    },
    async readFile() { throw new Error('sin lecturas') },
    async writeFile() {},
    async uploadArtifact() { return { uri: 'gs://x/dist', artifactId: 'a1' } },
  }
  return { runner, commands }
}

test('P23: en sombra la rúbrica se mide y se registra sin bloquear; encendida, bloquea y la revisión ve el modo oscuro', async () => {
  const found = ['Diseño · objetivos de 44 px: 2 controles más pequeños en móvil: «+» 28×28 px.', 'Marca: «src/App.tsx» menciona «iPhone»; …']
  const logs: string[] = []
  const log = console.log
  console.log = (line: unknown) => { logs.push(String(line)) }
  try {
    const reviews: { checklist: readonly string[]; screenshots: Record<string, string> }[] = []
    const shadow = workspace(found)
    const result = await verifyProject(shadow.runner, { cwd: 'project', template: 'web', title: 'Gastos', design: 'shadow',
      review: async input => { reviews.push(input); return [] }, revise: async () => {} })
    assert.equal(result.ok, true, 'en sombra no bloquea')
    assert.ok(shadow.commands.some(cmd => cmd.endsWith('browser-audit.mjs dist --design')))
    assert.deepEqual(JSON.parse(logs.find(line => line.includes('design.shadow'))!), { event: 'design.shadow', round: 1, count: 2,
      kinds: ['Diseño · objetivos de 44 px', 'Marca'] }, 'el registro lleva tipos, no texto de la app')
    assert.equal(reviews[0].checklist.length, 5, 'en sombra la revisión es la de siempre')
    assert.equal(reviews[0].screenshots.desktopDark, undefined)

    const on = workspace(found)
    const revisions: string[][] = []
    const blocked = await verifyProject(on.runner, { cwd: 'project', template: 'web', title: 'Gastos', design: 'on',
      review: async input => { reviews.push(input); return [] }, revise: async ({ problems }) => { revisions.push(problems) } })
    assert.equal(blocked.ok, false)
    assert.deepEqual(revisions[0], found)
    assert.deepEqual(reviews[1].checklist, DESIGN_CHECKLIST)
    assert.equal(reviews[1].screenshots.mobileDark, 'project/.nexo-audit/mobile-dark.png')

    const passing = await verifyProject(workspace([]).runner, { cwd: 'project', template: 'web', title: 'Gastos', design: 'on', review: async () => [], revise: async () => {} })
    assert.equal(passing.ok, true)
    const off = workspace(found)
    assert.equal((await verifyProject(off.runner, { cwd: 'project', template: 'web', title: 'Gastos', review: async () => [], revise: async () => {} })).ok, true)
    assert.ok(off.commands.every(cmd => !cmd.includes('--design')), 'apagada, como antes')
  } finally { console.log = log }
  assert.deepEqual(designKinds(['A: x', 'A: y', 'B: z']), ['A', 'B'])
})

test('P23: la bandera llega a la entrega web (no a carteles estáticos) y la guía dice lo que se comprueba', async () => {
  const calls: unknown[] = []
  const ctx = (design?: 'off' | 'shadow' | 'on') => ({ design, missionId: 'm1', signal: new AbortController().signal,
    store: { emit: async () => {}, artifact: async () => {}, claim: async () => ({ state: 'new' }), complete: async () => {} },
    project: { instructions: '', verify: async (input: unknown) => { calls.push(input); return { ok: false, problems: ['x'] } } } }) as unknown as ToolContext
  await executeTool(ctx('on'), 'artifact_save', 't1', { kind: 'web', title: 'Gastos', path: 'project', template: 'web' })
  await executeTool(ctx('shadow'), 'artifact_save', 't2', { kind: 'web', title: 'Gastos', path: 'project', template: 'web' })
  await executeTool(ctx('off'), 'artifact_save', 't3', { kind: 'web', title: 'Gastos', path: 'project', template: 'web' })
  await executeTool(ctx('on'), 'artifact_save', 't4', { kind: 'web', title: 'Cartel', path: 'project', template: 'static' })
  assert.deepEqual(calls, [{ cwd: 'project', title: 'Gastos', template: 'web', design: 'on' }, { cwd: 'project', title: 'Gastos', template: 'web', design: 'shadow' },
    { cwd: 'project', title: 'Gastos', template: 'web' }, { cwd: 'project', title: 'Cartel', template: 'static' }])
  const guide = await designGuide()
  for (const rule of [/44 × 44 px/, /system-ui/, /prefers-color-scheme: dark/, /AA/, /Estados/, /SF Symbols/, /nunca\*\* copiar recursos/])
    assert.match(guide, rule)
})
