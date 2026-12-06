import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { LocalRunnerWorkspace, type RunnerWorkspace } from './workspace.ts'

async function fixture(t: TestContext) {
  const parent = await realpath(await mkdtemp(join(tmpdir(), 'nexo-workspace-')))
  t.after(() => rm(parent, { recursive: true, force: true }))
  const root = join(parent, 'work')
  await mkdir(root)
  return { parent, root }
}

test('lee y escribe texto y binarios bajo el workspace', async t => {
  const { root } = await fixture(t)
  const workspace: RunnerWorkspace = new LocalRunnerWorkspace({ root })
  await workspace.writeFile('src/index.txt', 'hola')
  assert.equal((await workspace.readFile('src/index.txt')).toString(), 'hola')
  const bytes = Buffer.from([0, 255, 10])
  await workspace.writeFile('src/index.txt', bytes)
  assert.deepEqual(await workspace.readFile('src/index.txt'), bytes)
})

test('materializa los adjuntos en inputs e impide salirse del workspace', async t => {
  const { root } = await fixture(t)
  const workspace = new LocalRunnerWorkspace({ root })
  const bytes = Buffer.from([0, 255, 10])
  await workspace.installInputs([{ name: 'muestra.pdf', data: bytes.toString('base64') }])
  assert.deepEqual(await readFile(join(root, 'inputs', 'muestra.pdf')), bytes)
  await assert.rejects(workspace.installInputs([{ name: '../fuera.pdf', data: '' }]), /Nombre de adjunto/)
})

test('ejecuta en un subdirectorio con el entorno indicado y conserva el código y la salida', async t => {
  const { root } = await fixture(t)
  const workspace = new LocalRunnerWorkspace({ root })
  await workspace.writeFile('src/input.txt', 'archivo')
  assert.deepEqual(await workspace.exec('cat input.txt; printf "%s" "$VALUE" >&2; exit 7', { cwd: 'src', env: { VALUE: 'aviso' } }), {
    code: 7, stdout: 'archivo', stderr: 'aviso', timedOut: false,
  })
})

test('npm usa el proxy del Job antes que el registro de build sin heredar credenciales', async t => {
  const { root } = await fixture(t)
  const original = process.env
  process.env = { ...original, NPM_REGISTRY: 'https://npm-proxy.example.test/', npm_config_registry: 'https://build.example.test/',
    NEXO_RUNNER_TOKEN: 'token-de-prueba' }
  t.after(() => { process.env = original })
  const workspace = new LocalRunnerWorkspace({ root })
  const command = 'printf "%s %s %s %s" "$npm_config_registry" "$npm_config_ignore_scripts" "$npm_config_replace_registry_host" "$NEXO_RUNNER_TOKEN"'
  assert.equal((await workspace.exec(command)).stdout, 'https://npm-proxy.example.test/ true always ')
  delete process.env.NPM_REGISTRY
  assert.equal((await workspace.exec(command)).stdout, 'https://build.example.test/ true always ')
})

test('termina los procesos del comando al agotar el tiempo', async t => {
  const { root } = await fixture(t)
  const workspace = new LocalRunnerWorkspace({ root })
  const result = await workspace.exec('printf "inicio"; sleep 30 & wait', { timeoutMs: 250 })
  assert.deepEqual(result, { code: 124, stdout: 'inicio', stderr: '', timedOut: true })
})

test('usa dos minutos por defecto y admite un plazo explícito de hasta diez minutos', async t => {
  const { root } = await fixture(t)
  const workspace = new LocalRunnerWorkspace({ root })
  const timer = t.mock.method(globalThis, 'setTimeout')
  for (const [opts, expected] of [
    [{}, 120_000],
    [{ timeoutMs: 360_000 }, 360_000],
    [{ timeoutMs: 600_000 }, 600_000],
    [{ timeoutMs: 600_001 }, 600_000],
  ] as const) {
    timer.mock.resetCalls()
    assert.equal((await workspace.exec('exit 0', opts)).code, 0)
    assert(timer.mock.calls.some(call => call.arguments[1] === expected))
  }
})

test('rechaza rutas absolutas, escapes y enlaces simbólicos', async t => {
  const { parent, root } = await fixture(t)
  const workspace = new LocalRunnerWorkspace({ root })
  await writeFile(join(parent, 'fuera.txt'), 'intacto')
  await symlink(parent, join(root, 'escape'))
  await symlink(join(parent, 'fuera.txt'), join(root, 'archivo.txt'))
  await assert.rejects(workspace.exec('pwd', { cwd: '..' }), /relativa/)
  await assert.rejects(workspace.exec('pwd', { cwd: 'escape' }), /enlaces simbólicos/)
  await assert.rejects(workspace.readFile(join(parent, 'fuera.txt')), /relativa/)
  await assert.rejects(workspace.readFile('archivo.txt'), /enlaces simbólicos/)
  await assert.rejects(workspace.writeFile('../fuera.txt', 'modificado'), /relativa/)
  await assert.rejects(workspace.writeFile('escape/fuera.txt', 'modificado'), /enlaces simbólicos/)
  assert.equal(await readFile(join(parent, 'fuera.txt'), 'utf8'), 'intacto')
})

test('entrega el directorio y los metadatos al adaptador de artefactos, sin enlaces', async t => {
  const { parent, root } = await fixture(t)
  const meta = { kind: 'web', title: 'Entrega' } as const
  const artifact = { uri: 'gs://bucket/entrega', artifactId: 'entrega' }
  let uploads = 0
  const workspace = new LocalRunnerWorkspace({ root, async uploader(dir, received) {
    uploads++
    assert.equal(dir, join(root, 'dist'))
    assert.deepEqual(received, meta)
    assert.equal(await readFile(join(dir, 'index.html'), 'utf8'), 'entrega')
    return artifact
  } })
  await workspace.writeFile('dist/index.html', 'entrega')
  assert.deepEqual(await workspace.uploadArtifact('dist', meta), artifact)
  await assert.rejects(workspace.uploadArtifact('..', meta), /relativa/)
  await symlink(parent, join(root, 'dist', 'escape'))
  await assert.rejects(workspace.uploadArtifact('dist', meta), /archivos regulares/)
  assert.equal(uploads, 1)
  await assert.rejects(new LocalRunnerWorkspace({ root }).uploadArtifact('dist', meta), /almacén/)
})
