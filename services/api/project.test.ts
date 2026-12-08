import assert from 'node:assert/strict'
import test from 'node:test'
import { ProjectWorkspace } from './project.ts'
import { workspaceFiles, workspaceJob } from './workspace.ts'
import { OutputLimit, type Mission } from './mission.ts'
import type { Model, RepairStrategy } from './model.ts'
import { htmlDigest } from './canvas.ts'

const files = { 'src/App.jsx': 'export default () => <h1>Hola</h1>', 'test/app.test.js': 'import "node:test"' }
const entries = Object.keys(files).map(path => ({ path, purpose: path }))
const model: Model = {
  plan: async () => [], run: async () => '', expand: async () => ({}), reply: async () => '', verify: async () => ({ ok: true }),
  projectManifest: async () => entries,
  projectFile: async ({ file }) => ({ done: true, code: files[file.path as keyof typeof files] }),
  projectRepair: async () => ({ cause: 'source', instruction: 'Corregir la vista', paths: ['src/App.jsx'] }),
}
const mission: Mission = {
  id: 'a'.repeat(64), userId: 'test-user', goal: 'Crea una web', requestHash: 'demo', project: 'web', state: 'running', createdAt: 1, nextRunAt: 1,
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

test('conserva el contrato de módulos cuando sus descripciones superan los 300 caracteres', async () => {
  const objects = new Map<string, string>()
  const purpose = 'Describe las responsabilidades e imports. '.repeat(10) + 'Exporta la función calculatePayment.'
  const project = new ProjectWorkspace({
    available: true,
    run: async () => ({ ok: true, html: '<html></html>', logs: '# pass 1' }),
  }, { put: async (path, data) => { objects.set(path, data); return '1' }, read: async path => objects.get(path)! })
  const working = structuredClone(mission)
  await project.build(working, {
    ...model,
    projectManifest: async () => entries.map(entry => ({ ...entry, purpose })),
    projectFile: async request => {
      assert.equal(request.file.purpose, purpose)
      return model.projectFile!(request, new AbortController().signal)
    },
  }, [], () => {})
  assert.ok(working.projectBuild)
})

test('reanuda un borrador grande y simplifica el proyecto si el árbol completo supera el límite', async () => {
  const working = structuredClone(mission)
  const objects = new Map<string, string>()
  const modules = Array.from({ length: 4 }, (_, i) => ({ path: 'src/module-' + i + '.js', purpose: 'Módulo opcional' }))
  const previous = Object.fromEntries(modules.map(({ path }) => [path, 'x'.repeat(5800)]))
  const stored = JSON.stringify({ manifest: [...entries, ...modules], files: previous, pending: Object.keys(files) })
  working.projectDraft = htmlDigest(stored)
  objects.set('workspaces/' + working.id + '/' + working.projectDraft + '.json', stored)
  let replanned = false
  const project = new ProjectWorkspace({ available: true, run: async submitted => {
    assert.deepEqual(submitted, files)
    return { ok: true, html: '<html></html>', logs: '# pass 1' }
  } }, { put: async (path, data) => { objects.set(path, data); return '1' }, read: async path => objects.get(path)! })
  await project.build(working, {
    ...model,
    projectManifest: async goal => {
      assert.match(goal, /Crea una web.*\nMantén los requisitos explícitos/)
      replanned = true
      return entries
    },
    projectFile: async ({ file }) => ({ done: true, code: replanned ? files[file.path as keyof typeof files] : 'x'.repeat(800) }),
  }, [], () => {})
  assert.ok(replanned && working.projectBuild)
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
      if (!current) {
        assert.equal(maxChars, 4000)
        return { done: false, code: prefix }
      }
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

test('validarEmail conserva las aserciones y escala del parche a la reescritura y a la replanificación', async () => {
  const working = structuredClone(mission)
  const objects = new Map<string, string>()
  const logic = 'src/logic.js'
  const suite = 'test/app.test.js'
  const original = 'export const validarEmail = email => email.endsWith(".es")'
  const tests = `import test from 'node:test'
import { strictEqual as comprobar } from 'node:assert/strict'
import { validarEmail } from '../src/logic.js'
test('validarEmail debe retornar true para emails válidos', () => {
  comprobar(validarEmail('cliente@example.com'), true)
  comprobar(validarEmail('sin-arroba'), false)
})`
  const output = 'TAP version 13\nnot ok 1 - validarEmail debe retornar true para emails válidos\n  Expected: true\n  Actual: false\n'
  const failure = { name: 'validarEmail debe retornar true para emails válidos', expected: 'true', actual: 'false', stack: 'AssertionError\n    at test.cjs:39' }
  const strategies: RepairStrategy[] = []
  let invalid = true
  let jobs = 0
  const project = new ProjectWorkspace({ available: true, run: async submitted => {
    jobs++
    assert.equal(submitted[suite], tests)
    const { validarEmail } = await import('data:text/javascript,' + encodeURIComponent(submitted[logic]))
    return validarEmail('cliente@example.com') && !validarEmail('sin-arroba')
      ? { ok: true, html: '<html>Cafetería</html>', logs: '# pass 1' }
      : { ok: false, logs: output, failures: [failure] }
  } }, { put: async (path, data) => { objects.set(path, data); return '1' }, read: async path => objects.get(path)! })
  const repairModel: Model = {
    ...model,
    projectManifest: async () => [...entries, { path: logic, purpose: 'Validación de reservas' }],
    projectRepair: async request => {
      assert.equal(request.diagnostic, output)
      assert.equal(request.files[suite], tests)
      assert.equal(request.files[logic], original)
      assert.deepEqual(request.failingTests, [failure])
      if (invalid) { invalid = false; return { cause: 'source', paths: [logic] } }
      strategies.push(request.strategy)
      return request.strategy === 'rewrite'
        ? { cause: 'expectation', instruction: 'Contrastar la expectativa con el objetivo', paths: [suite] }
        : { cause: 'source', instruction: 'Aceptar dominios válidos sin restringir el TLD', paths: [logic] }
    },
    projectFile: async ({ file, repair }) => ({
      done: true,
      code: file.path === suite ? repair ? tests.replace("  comprobar(validarEmail('sin-arroba'), false)", '') : tests :
        file.path === logic ? repair?.strategy === 'replan' ? 'export const validarEmail = email => /^[^@ ]+@[^@ ]+[.][^@ ]+$/.test(email)' :
          original : files['src/App.jsx'],
    }),
  }
  const build = () => project.build(working, repairModel, [], () => {})
  await assert.rejects(build(), /validarEmail/)
  await assert.rejects(build(), /no cumple el esquema/)
  assert.equal(working.projectRepairState!.attempts, 0)
  assert.equal(jobs, 1)
  working.projectRepairState!.attempts = 1
  await assert.rejects(build(), /repitió una versión/)
  working.projectRepairState!.attempts = 2
  await assert.rejects(build(), /reducía o deshabilitaba/)
  working.projectRepairState!.attempts = 4
  await build()
  assert.deepEqual(strategies, ['patch', 'rewrite', 'replan'])
  assert.equal(jobs, 2)
  assert.equal(working.projectRepair, undefined)
  assert.equal(working.projectTestFailures, undefined)
})

test('corrige el dato fijo de un test de reserva sin reescribirlo ni reducir aserciones', async () => {
  const working = structuredClone(mission)
  const objects = new Map<string, string>()
  const suite = 'test/app.test.js'
  const fixedDate = "'2024-12-25'"
  const future = 'futureDate()'
  const original = `import assert from 'node:assert/strict'
import test from 'node:test'
const futureDate = () => new Date(Date.now() + 86400000).toISOString().slice(0, 10)
test('fecha futura', () => assert.ok(new Date(${fixedDate}) > new Date()))
test('fecha de reserva', () => assert.ok(new Date(${fixedDate}) > new Date()))`
  const output = 'TAP version 13\nnot ok 1 - fecha futura'
  let jobs = 0
  const project = new ProjectWorkspace({ available: true, run: async submitted => {
    if (++jobs === 1) return { ok: false, logs: output }
    assert.equal(submitted[suite], original.replaceAll(fixedDate, future))
    assert.equal(submitted['src/App.jsx'], files['src/App.jsx'])
    return { ok: true, html: '<html>Cafetería</html>', logs: '# pass 2' }
  } }, { put: async (path, data) => { objects.set(path, data); return '1' }, read: async path => objects.get(path)! })
  const repairModel: Model = {
    ...model,
    projectRepair: async request => {
      assert.equal(request.diagnostic, output)
      assert.equal(request.files[suite], original)
      return { cause: 'expectation', instruction: 'El caso válido requiere una fecha futura', paths: [suite],
        testEdits: [{ before: fixedDate, after: future, occurrences: 2 }] }
    },
    projectFile: async ({ file, repair }) => {
      assert.equal(repair, undefined)
      return { done: true, code: file.path === suite ? original : files['src/App.jsx'] }
    },
  }
  await assert.rejects(project.build(working, repairModel, [], () => {}), { status: 422 })
  await project.build(working, repairModel, [], () => {})
  assert.equal(jobs, 2)
})

test('replanifica un import ausente añadiendo un módulo sin cambiar el test', async () => {
  const objects = new Map<string, string>()
  const working = structuredClone(mission)
  const app = 'src/App.jsx'
  const header = 'src/Header.jsx'
  const importer = 'import Header from "./Header.jsx"; export default Header'
  const original = { ...files, [app]: importer }
  const output = 'src/App.jsx: Could not resolve "./Header.jsx"'
  const project = new ProjectWorkspace({ available: true, run: async submitted => {
    assert.equal(submitted['test/app.test.js'], files['test/app.test.js'])
    if (submitted[header]) return { ok: true, html: '<html>Cafetería</html>', logs: '# pass 1' }
    return { ok: false, logs: output }
  } }, { put: async (path, data) => { objects.set(path, data); return '1' }, read: async path => objects.get(path)! })
  const repairModel: Model = {
    ...model,
    projectRepair: async request => {
      assert.equal(request.strategy, 'replan')
      assert.equal(request.diagnostic, output)
      return { cause: 'integration', instruction: 'Implementar el encabezado del diseño', paths: [app],
        add: [{ path: header, purpose: 'export default Header, encabezado de la cafetería' }] }
    },
    projectFile: async ({ file, manifest }) => {
      if (file.path === header) {
        assert.ok(manifest.some(item => item.path === header))
        return { done: true, code: 'export default () => <h1>Cafetería</h1>' }
      }
      return { done: true, code: original[file.path as keyof typeof original] }
    },
  }
  await assert.rejects(project.build(working, repairModel, [], () => {}), { status: 422 })
  working.projectRepairState!.attempts = 4
  await project.build(working, repairModel, [], () => {})
  assert.equal((await project.read(working)).files[header], 'export default () => <h1>Cafetería</h1>')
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
