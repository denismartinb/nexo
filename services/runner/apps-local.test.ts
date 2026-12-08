// P21 · Apps locales: el almacén de datos de la plantilla, el recorrido de uso y la verificación como app.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createStore } from './templates/web/src/lib/store.ts'
import { parseFlow } from './templates/verification/flow.mjs'
import { verifyProject } from './verify-project.ts'
import { executeTool } from './tools/index.ts'
import type { RunnerWorkspace } from './workspace.ts'
import type { ToolContext } from './tools/types.ts'

const memoryStorage = () => {
  const items = new Map<string, string>()
  return { items, getItem: (k: string) => items.get(k) ?? null, setItem: (k: string, v: string) => { items.set(k, v) }, removeItem: (k: string) => { items.delete(k) } }
}
type V1 = { gastos: { concepto: string; importe: number }[] }
type V2 = { gastos: { concepto: string; centimos: number; categoria: string }[] }

test('P21 · I-P1: los datos se guardan, sobreviven a «recargar» y migran de esquema sin perderse', () => {
  const storage = memoryStorage()
  const v1 = createStore<V1>({ app: 'gastos', version: 1, initial: { gastos: [] }, storage })
  assert.equal(v1.persistent, true)
  v1.update(d => ({ gastos: [...d.gastos, { concepto: 'Café', importe: 2.5 }] }))
  // «Recargar»: otra instancia sobre el mismo almacenamiento.
  assert.deepEqual(createStore<V1>({ app: 'gastos', version: 1, initial: { gastos: [] }, storage }).read().gastos, [{ concepto: 'Café', importe: 2.5 }])
  // Nueva versión de la app con migración 1 → 2.
  const v2 = createStore<V2>({ app: 'gastos', version: 2, initial: { gastos: [] }, storage, migrations: {
    2: data => ({ gastos: (data as V1).gastos.map(g => ({ concepto: g.concepto, centimos: Math.round(g.importe * 100), categoria: 'Sin categoría' })) }) } })
  assert.deepEqual(v2.read().gastos, [{ concepto: 'Café', centimos: 250, categoria: 'Sin categoría' }])
  assert.equal(JSON.parse(storage.items.get('nexo-app:gastos')!).version, 2, 'la migración queda guardada')
  // Una app más vieja no pisa datos más nuevos, y sin migración no se inventa nada.
  assert.throws(() => createStore<V1>({ app: 'gastos', version: 1, initial: { gastos: [] }, storage }).read(), /versión más nueva/)
  assert.throws(() => createStore({ app: 'gastos', version: 3, initial: {}, storage }).read(), /Falta la migración/)
  // Cada app en su clave; el nombre no se presta a colisiones.
  createStore({ app: 'tareas', version: 1, initial: { n: 1 }, storage }).write({ n: 2 })
  assert.deepEqual([...storage.items.keys()].sort(), ['nexo-app:gastos', 'nexo-app:tareas'])
  assert.throws(() => createStore({ app: '../x', version: 1, initial: {}, storage }), /no válido/)
})

test('P21: exportar, importar y borrar; sin almacenamiento la app funciona en memoria y lo dice', () => {
  const storage = memoryStorage()
  const store = createStore<V1>({ app: 'gastos', version: 1, initial: { gastos: [] }, storage })
  store.write({ gastos: [{ concepto: 'Pan', importe: 1.2 }] })
  const copy = JSON.parse(store.exportJson())
  assert.deepEqual([copy.app, copy.version, copy.data], ['gastos', 1, { gastos: [{ concepto: 'Pan', importe: 1.2 }] }])
  store.clear()
  assert.deepEqual(store.read(), { gastos: [] })
  assert.equal(storage.items.size, 0)
  assert.deepEqual(store.importJson(JSON.stringify(copy)).gastos.length, 1)
  assert.throws(() => store.importJson('{"x":1}'), /no válidos/)
  // Vista previa en caja de arena: sin almacenamiento.
  const preview = createStore<V1>({ app: 'gastos', version: 1, initial: { gastos: [] }, storage: null })
  assert.equal(preview.persistent, false)
  preview.update(d => ({ gastos: [...d.gastos, { concepto: 'Té', importe: 1 }] }))
  assert.equal(preview.read().gastos.length, 1)
  // Sin espacio: un error claro, no datos a medias.
  const full = { ...memoryStorage(), setItem: () => { throw new Error('QuotaExceededError') } }
  assert.throws(() => createStore({ app: 'gastos', version: 1, initial: {}, storage: full }).write({ a: 1 }), /No queda espacio/)
  // Lo leído es una copia: cambiarlo no cambia lo guardado.
  const read = store.read(); read.gastos.push({ concepto: 'X', importe: 0 })
  assert.equal(store.read().gastos.length, 1)
})

test('P21: el recorrido de uso exige crear algo, recargar y comprobar después', () => {
  const good = { steps: [{ fill: 'Concepto', value: 'Café' }, { click: 'Añadir gasto' }, { reload: true }, { expect: 'Café' }] }
  assert.deepEqual(parseFlow(good), { steps: good.steps })
  assert.match(parseFlow({ steps: [{ fill: 'Concepto', value: 'Café' }, { click: 'Añadir' }, { expect: 'Café' }] }).problems![0], /reload/)
  assert.match(parseFlow({ steps: [{ click: 'Añadir' }, { expect: 'Café' }, { reload: true }] }).problems![0], /después de recargar/)
  assert.match(parseFlow({ steps: [{ expect: 'Hola' }, { reload: true }, { expect: 'Hola' }] }).problems![0], /no crea ni cambia/)
  assert.match(parseFlow({ steps: [{ evaluate: 'localStorage.clear()' }, { reload: true }, { expect: 'x' }] }).problems![0], /paso no válido/)
  assert.ok(parseFlow({ steps: [] }).problems)
  assert.ok(parseFlow(null).problems)
})

function fakeWorkspace() {
  const commands: string[] = []
  const runner: RunnerWorkspace = {
    async exec(cmd) {
      commands.push(cmd)
      const stdout = cmd.startsWith('node /opt/nexo/') ? JSON.stringify({ screenshots: { desktop: '.nexo-audit/desktop.png', mobile: '.nexo-audit/mobile.png' },
        problems: [], performance: 90, accessibility: 95 }) : cmd === 'npm test -- --test-reporter=tap' ? '# pass 1\n' : ''
      return { code: 0, stdout, stderr: '', timedOut: false }
    },
    async readFile() { throw new Error('sin lecturas') },
    async writeFile() {},
    async uploadArtifact() { return { uri: 'gs://x/dist', artifactId: 'a1' } },
  }
  return { runner, commands }
}

test('P21: con `apps.publish` la entrega web se verifica como app; apagada, como siempre', async () => {
  const calls: unknown[] = []
  const ctx = (apps?: 'on' | 'off') => ({ apps, missionId: 'm1', signal: new AbortController().signal,
    store: { emit: async () => {}, artifact: async () => {}, claim: async () => ({ state: 'new' }), complete: async () => {} },
    project: { instructions: '', verify: async (input: unknown) => { calls.push(input); return { ok: false, problems: ['x'] } } } }) as unknown as ToolContext
  await executeTool(ctx('on'), 'artifact_save', 't1', { kind: 'web', title: 'Gastos', path: 'project', template: 'web' })
  await executeTool(ctx('off'), 'artifact_save', 't2', { kind: 'web', title: 'Gastos', path: 'project', template: 'web' })
  await executeTool(ctx('on'), 'artifact_save', 't3', { kind: 'web', title: 'Cartel', path: 'project', template: 'static' })
  assert.deepEqual(calls, [{ cwd: 'project', title: 'Gastos', template: 'web', app: true },
    { cwd: 'project', title: 'Gastos', template: 'web' }, { cwd: 'project', title: 'Cartel', template: 'static' }])

  for (const app of [true, false]) {
    const w = fakeWorkspace()
    const result = await verifyProject(w.runner, { cwd: 'project', template: 'web', title: 'Gastos', ...(app ? { app } : {}), review: async () => [], revise: async () => {} })
    assert.equal(result.ok, true)
    assert.equal(w.commands.find(c => c.startsWith('node /opt/nexo/')), 'node /opt/nexo/project-verification/browser-audit.mjs dist' + (app ? ' --app' : ''))
  }
})
