import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { maxCheckoutBytes, prepareProjectWorkspace } from './project-workspace.ts'
import { LocalRunnerWorkspace } from './workspace.ts'

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'nexo-project-bootstrap-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return { root, workspace: new LocalRunnerWorkspace({ root }) }
}

test('una misión nueva recibe la plantilla ejecutable sin depender de que el modelo la reconstruya', async t => {
  const { root, workspace } = await fixture(t)
  const instructions = await prepareProjectWorkspace(workspace, null)
  const pkg = JSON.parse(await readFile(join(root, 'project/package.json'), 'utf8'))
  assert.equal(pkg.scripts.build, 'vite build')
  assert.ok(pkg.scripts.typecheck && pkg.scripts.lint && pkg.scripts.test)
  assert.match(await readFile(join(root, 'project/src/App.tsx'), 'utf8'), /export function App/)
  assert.match(instructions, /sustituye su contenido inicial/)
  assert.match(instructions, /artifact_save con path="project", template="web"/)
})

test('una reedición parte de los bytes de la versión existente, no de la plantilla', async t => {
  const { root, workspace } = await fixture(t)
  const app = '<h1>Estudio Único</h1>'
  const binary = Buffer.from([137, 80, 78, 71, 0, 255])
  const instructions = await prepareProjectWorkspace(workspace, { version: 3, files: [
    { path: 'src/App.tsx', data: Buffer.from(app).toString('base64') },
    { path: 'public/portfolio.png', data: binary.toString('base64') },
  ] })
  assert.equal(await readFile(join(root, 'project/src/App.tsx'), 'utf8'), app)
  assert.deepEqual(await readFile(join(root, 'project/public/portfolio.png')), binary)
  await assert.rejects(readFile(join(root, 'project/vite.config.ts')), { code: 'ENOENT' })
  assert.match(instructions, /versión 3/)
  assert.match(instructions, /no lo regeneres/)
})

test('valida toda la restauración antes de escribir y rechaza rutas, secretos y duplicados', async t => {
  const { root, workspace } = await fixture(t)
  const good = { path: 'src/App.tsx', data: Buffer.from('original').toString('base64') }
  for (const path of ['../outside', 'src/../outside', '/outside', '.git/config', '.env', '.env.local', '.npmrc', 'node_modules/package/index.js']) {
    await assert.rejects(prepareProjectWorkspace(workspace, { version: 1, files: [good, { ...good, path }] }))
    assert.deepEqual(await readdir(root), [])
  }
  await assert.rejects(prepareProjectWorkspace(workspace, { version: 1, files: [good, good] }))
  await assert.rejects(prepareProjectWorkspace(workspace, { version: 1, files: [good, { path: 'bad', data: 'not-base64!' }] }))
  assert.deepEqual(await readdir(root), [])
})

test('una versión incompleta o demasiado grande falla sin sustituirla por una plantilla', async t => {
  const { root, workspace } = await fixture(t)
  for (const version of [0, -1, 1.1]) {
    await assert.rejects(prepareProjectWorkspace(workspace, { version, files: [{ path: 'a', data: '' }] }))
  }
  await assert.rejects(prepareProjectWorkspace(workspace, { version: 1, files: [] }))
  await assert.rejects(prepareProjectWorkspace(workspace, { version: 1, files: [
    { path: 'a', data: Buffer.alloc(maxCheckoutBytes).toString('base64') },
    { path: 'b', data: 'YQ==' },
  ] }), /límite de edición/)
  assert.deepEqual(await readdir(root), [])
})
