import assert from 'node:assert/strict'
import test from 'node:test'
import { ProjectWorkspace } from './project.ts'
import { workspaceFiles, workspaceJob } from './workspace.ts'
import { OutputLimit, type Mission } from './mission.ts'
import type { Model } from './model.ts'

const files = { 'src/App.jsx': 'export default () => <h1>Hola</h1>', 'test/app.test.js': 'import "node:test"' }
const entries = Object.keys(files).map(path => ({ path, purpose: path }))
const model: Model = {
  plan: async () => [], run: async () => '', expand: async () => ({}), reply: async () => '', verify: async () => ({ ok: true }),
  projectManifest: async () => entries,
  projectFile: async ({ file }) => ({ done: true, code: files[file.path as keyof typeof files] }),
  projectRepair: async () => ['src/App.jsx'],
}
const mission: Mission = {
  id: 'a'.repeat(64), goal: 'Crea una web', requestHash: 'demo', project: 'web', state: 'running', createdAt: 1, nextRunAt: 1,
  attempts: 0, plan: [], chat: [], steps: {}, decisions: [], events: [],
}

test('envía un Job por digest con raíz de solo lectura, sin token ni comando del modelo', () => {
  assert.equal(workspaceFiles.safeParse({ ...files, 'src/../invalido.js': 'true' }).success, false)
  const pod = workspaceJob('nexo-build-demo', 'nexo-workspace@sha256:demo', files).spec.template.spec
  assert.equal(pod.runtimeClassName, 'gvisor')
  assert.equal(pod.automountServiceAccountToken, false)
  assert.equal(pod.containers[0].securityContext.readOnlyRootFilesystem, true)
  assert.equal(Object.hasOwn(pod.containers[0], 'command'), false)
  assert.deepEqual(JSON.parse(pod.containers[0].env[0].value), files)
})

test('conserva archivos y pruebas de una compilación privada verificada por digest', async () => {
  const objects = new Map<string, string>()
  const project = new ProjectWorkspace({ available: true, run: async submitted => {
    assert.deepEqual(submitted, files)
    return { ok: true, html: '<html></html>', logs: '# pass 1' }
  } }, {
    put: async (path, data, _type, generation) => {
      assert.equal(generation, '0')
      objects.set(path, data)
      return '1'
    },
    read: async path => objects.get(path)!,
  })
  const working = structuredClone(mission)
  await project.build(working, model, ['Diseño'], () => {})
  assert.match(working.projectBuild!.digest, /^[a-f0-9]{64}$/)
  assert.deepEqual(await project.read(working), { html: '<html></html>', files, logs: '# pass 1' })
  objects.set('workspaces/' + working.id + '/' + working.projectBuild!.digest + '.json', '{}')
  await assert.rejects(project.read(working), { status: 409 })
})

test('genera archivos en paralelo, continúa tras el límite y cambia solo el archivo que falló', async () => {
  const working = structuredClone(mission)
  const objects = new Map<string, string>()
  let jobs = 0
  const project = new ProjectWorkspace({ available: true, run: async submitted => {
    assert.equal(submitted['test/app.test.js'], files['test/app.test.js'])
    if (++jobs === 1) return { ok: false, logs: 'Fallo anterior: src/App.jsx' }
    assert.match(submitted['src/App.jsx'], /corregido/)
    return { ok: true, html: '<html></html>', logs: '# pass 1' }
  } }, { put: async (path, data) => { objects.set(path, data); return '1' }, read: async path => objects.get(path)! })
  const prefix = 'const title = "Hola"\n'
  const started = Promise.withResolvers<void>()
  const calls: string[] = []
  const maxCharsSeen: number[] = []
  const modelWithRepair: Model = {
    ...model,
    projectFile: async ({ file, prefix: current, maxChars, diagnostic, previous }) => {
      calls.push(file.path)
      if (file.path === 'test/app.test.js') { started.resolve(); return { done: true, code: files[file.path] } }
      await started.promise
      if (diagnostic) {
        assert.match(diagnostic, /Fallo anterior/)
        assert.equal(previous, prefix + 'export default () => <h1>{title}</h1>')
        return { done: true, code: 'export default () => <h1>corregido</h1>' }
      }
      if (!current) return { done: false, code: prefix }
      assert.equal(current, prefix)
      maxCharsSeen.push(maxChars)
      if (maxChars === 2000) throw new OutputLimit()
      return { done: true, code: 'export default () => <h1>{title}</h1>' }
    },
  }
  await assert.rejects(project.build(working, modelWithRepair, [], () => {}), /Fallo anterior/)
  assert.deepEqual(maxCharsSeen, [2000, 1000])
  assert.ok(working.projectDraft)
  const before = calls.length
  await project.build(working, modelWithRepair, [], () => {})
  assert.deepEqual(calls.slice(before), ['src/App.jsx'])
  assert.equal(working.projectRepair, undefined)
})

test('la cafetería llega al Job aunque el CSS exceda el límite y Gemini repita código con vallas y texto', async () => {
  const working = structuredClone(mission)
  const sheet = { path: 'src/styles.css', purpose: 'Estilos de la cafetería' }
  const layout = { path: 'src/layout.css', purpose: 'Layout, importado desde styles.css' }
  const known = [...entries, sheet]
  const objects = new Map<string, string>()
  const css = '.menu { color: brown; }'
  const attempts: Array<[string, boolean]> = []
  let split = false
  const runner = new ProjectWorkspace({ available: true, async run(submitted) {
    assert.deepEqual(submitted, { ...files, [sheet.path]: '@import "./layout.css";', [layout.path]: css + '\n.reservas { display: grid; }' })
    return { ok: true, html: '<html>Cafetería</html>', logs: '# pass 1' }
  } }, { put: async (path, data) => { objects.set(path, data); return '1' }, read: async path => objects.get(path)! })
  const fenced = (body: string, language: string) => '\x60\x60\x60' + language + '\n' + body + '\n\x60\x60\x60'
  await runner.build(working, {
    ...model,
    projectManifest: async () => known,
    async projectSplit({ file, manifest, slots, retry }) {
      assert.deepEqual(file, sheet)
      assert.deepEqual(manifest, known)
      assert.ok(slots > 0)
      if (!retry) return [sheet, { ...layout, path: 'src/styles/layout.css' }]
      split = true
      return [{ ...sheet, purpose: 'Importar layout.css' }, layout]
    },
    async projectFile({ file, prefix, manifest, compact }) {
      attempts.push([file.path, !!compact])
      if (file.path === sheet.path && !split) return { code: '/* Reserva */\n'.repeat(500), done: false }
      if (file.path === sheet.path) {
        assert.ok(manifest.some(piece => piece.path === layout.path))
        return 'Aquí va el CSS.\n' + fenced('@import "./layout.css";', 'css') + '\nListo.'
      }
      if (file.path === layout.path) {
        if (!prefix) return { code: css, done: false }
        const next = { code: fenced(css + '\n.reservas { display: grid; }', 'css'), done: true }
        return 'Continuación:\n' + fenced(JSON.stringify(next), 'json') + '\nFin.'
      }
      return { code: files[file.path as keyof typeof files], done: true }
    },
  }, [], () => {})
  assert.ok(working.projectBuild)
  assert.deepEqual(attempts.filter(([path]) => path === sheet.path), [[sheet.path, false], [sheet.path, true], [sheet.path, false]])
  for (const file of entries) assert.equal(attempts.filter(([path]) => path === file.path).length, 1)
})
