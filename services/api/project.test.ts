import assert from 'node:assert/strict'
import test from 'node:test'
import { ProjectWorkspace } from './project.ts'
import { workspaceFiles, workspaceJob } from './workspace.ts'
import type { Mission } from './mission.ts'
import type { Model } from './model.ts'

const files = { 'src/App.jsx': 'export default () => <h1>Hola</h1>', 'test/app.test.js': 'import "node:test"' }
const model: Model = {
  plan: async () => [], run: async () => '', expand: async () => ({}), reply: async () => '', verify: async () => ({ ok: true }),
  code: async (_goal, _design, repair) => { assert.equal(repair, 'Fallo anterior'); return files },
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
  await project.build(working, model, ['Diseño'], () => {}, 'Fallo anterior')
  assert.match(working.projectBuild!.digest, /^[a-f0-9]{64}$/)
  assert.deepEqual(await project.read(working), { html: '<html></html>', files, logs: '# pass 1' })
  objects.set([...objects.keys()][0], '{}')
  await assert.rejects(project.read(working), { status: 409 })
})
