import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { buildProject, writeInputs } from './runner.mjs'

const modules = fileURLToPath(new URL('../../apps/web/node_modules', import.meta.url))
test('materializa los bytes de los adjuntos y rechaza rutas fuera de inputs', async () => {
  const temp = await mkdtemp(join(tmpdir(), 'nexo-inputs-'))
  try {
    const file = { name: 'informe.pdf', data: 'AP8=' }
    await assert.rejects(writeInputs([{ ...file, name: '../informe.pdf' }], temp), /Adjunto no válido/)
    await writeInputs([file], temp)
    assert.deepEqual(await readFile(join(temp, 'inputs', file.name)), Buffer.from([0, 255]))
  } finally { await rm(temp, { recursive: true, force: true }) }
})
const files = {
  'src/App.jsx': "import './styles.css'; export default function App() { return <h1>Cafetería Bruma</h1> }",
  'src/styles.css': 'h1 { color: rebeccapurple }',
  'test/app.test.js': "import test from 'node:test'; import assert from 'node:assert/strict'; test('reserva', () => assert.equal(2+2,4))",
}
async function build(tree, progress) {
  const temp = await mkdtemp(join(tmpdir(), 'nexo-build-'))
  try { return await buildProject(tree, temp, modules, progress) }
  finally { await rm(temp, { recursive: true, force: true }) }
}
test('compila React localmente y entrega HTML autocontenido después de las pruebas', async () => {
  const stages = []
  const result = await build(files, stage => stages.push(stage))
  assert.equal(result.ok, true, result.logs)
  assert.ok(/Cafeter(?:í|\\xED)a Bruma/i.test(result.html))
  assert.match(result.html, /color:#639/)
  assert.match(result.logs, /# pass 1/)
  assert.equal(stages.length, 2)
})
test('no entrega una vista si un test falla y rechaza rutas fuera del proyecto', async () => {
  const failed = await build({ ...files, 'test/app.test.js': files['test/app.test.js'].replace('2+2', '2+3') })
  assert.equal(failed.ok, false)
  assert.equal(failed.html, undefined)
  assert.match(failed.logs, /not ok/)
  assert.deepEqual(failed.failures.map(({ name, expected, actual }) => ({ name, expected, actual })),
    [{ name: 'reserva', expected: '4', actual: '5' }])
  assert.match(failed.failures[0].stack, /AssertionError/)
  await assert.rejects(build({ ...files, 'src/../escape.js': 'export default true' }), /Árbol de proyecto no válido/)
})

test('conserva fallos tardíos aunque el prefijo de TAP visible no los incluya', async () => {
  const passed = Array.from({ length: 30 }, (_, i) => `test('caso correcto ${i}', () => assert.ok(true))`).join('\n')
  const suite = `import test from 'node:test'; import assert from 'node:assert/strict';
${passed}
test('fecha válida', () => assert.equal(false, true))
test('otro fallo', () => { throw Error('fallo sin aserción') })`
  const failed = await build({ ...files, 'test/app.test.js': suite })
  assert.equal(failed.ok, false)
  assert.equal(failed.logs.includes('fallo sin aserción'), false)
  assert.deepEqual(failed.failures.map(({ name, expected, actual }) => ({ name, expected, actual })), [
    { name: 'fecha válida', expected: 'true', actual: 'false' },
    { name: 'otro fallo', expected: null, actual: null },
  ])
})
