import { spawnSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { buildProject } from '../workspace/runner.mjs'
import { htmlDigest } from '../api/canvas.ts'
import { releaseProject } from '../api/project-release.ts'
import { previewInput } from './project-preview.mjs'

const checks = [
  { kind: 'text', name: 'Cafetería Bruma' },
  { kind: 'button', name: 'Ver horarios' },
  { kind: 'text', name: 'Abierto de 9 a 17' },
]
const files = {
  'src/App.jsx': `import { useState } from 'react';
    export default function App() {
      const [show, setShow] = useState(false)
      return <main><h1>Cafetería Bruma</h1><button type="button" onClick={() => setShow(true)}>Ver horarios</button>
        {show && <p>Abierto de 9 a 17</p>}</main>
    }`,
  'test/app.test.js': "import test from 'node:test'; import App from '../src/App.jsx'; import assert from 'node:assert/strict'; test('componente disponible', () => assert.equal(typeof App,'function'))",
}
function run(html, actions) {
  const result = spawnSync('docker', ['run', '--rm', '-i', '--network', 'none', '--read-only', '--tmpfs', '/tmp:rw,size=128m',
    '--cap-drop', 'ALL', '--pids-limit', '120', '--memory', '768m', '--cpus', '1',
    '--security-opt', 'no-new-privileges',
    ...(process.env.NEXO_SMOKE_SECCOMP ? ['--security-opt', 'seccomp=' + process.env.NEXO_SMOKE_SECCOMP] : []),
    'nexo-browser-worker:project-preview-local', 'node', 'project-preview-cli.mjs'], {
    input: JSON.stringify({ html, checks: actions }), encoding: 'utf8', timeout: 40_000, maxBuffer: 1_000_000,
  })
  const report = JSON.parse(result.stdout || '{}')
  return { status: result.status, report, error: result.stderr }
}
const directory = await mkdtemp(join(tmpdir(), 'nexo-preview-smoke-'))
try {
  const build = await buildProject(files, directory, fileURLToPath(new URL('../../prototype/node_modules', import.meta.url)))
  assert.equal(build.ok, true, build.logs)
  previewInput({ html: build.html, checks })
  const objects = new Map()
  let count = 0
  const release = await releaseProject(true, { mission: 'a'.repeat(64), version: 1, bucket: 'nexo-sites-local',
    sha256: htmlDigest(build.html), previousGeneration: '0', html: build.html, approved: true }, () => ({
    async put(name, content, _type, generation) {
      assert.equal(generation, '0')
      assert.equal(objects.has(name), false)
      objects.set(name, content)
      return String(objects.size)
    },
    async read(name) { return objects.get(name) },
  }), async current => {
    const pass = run(current, checks)
    assert.equal(pass.status, 0, pass.error || JSON.stringify({ passed: pass.report.passed, errors: pass.report.errors, denied: pass.report.denied }))
    assert.equal(pass.report.passed, 3)
    assert.equal(pass.report.errors, 0)
    assert.equal(pass.report.denied, 0)
    const screenshot = Buffer.from(pass.report.jpeg, 'base64')
    assert.ok(screenshot.length > 1000)
    if (++count === 2 && process.argv[2]) await writeFile(process.argv[2], screenshot)
    return pass.report
  })
  assert.equal(count, 2)
  const active = JSON.parse(objects.get(release.uri.split('nexo-sites-local/')[1]))
  assert.equal(active.sha256, htmlDigest(objects.get(active.artifact)))
  console.log('Chromium aislado: React renderizado; clic; estado actualizado; 3/3 comprobaciones y captura.')
  console.log('Despliegue local: mismo SHA-256 y mismas comprobaciones antes y después de escribir; versión activada.')
  const invalid = run(build.html, [...checks, { kind: 'text', name: 'No existe' }])
  assert.equal(invalid.status, 1, invalid.error)
  assert.equal(invalid.report.ok, false)
  assert.equal(invalid.report.passed, 3)
  console.log('El operador rechaza una comprobación que el proyecto no cumple.')
} finally { await rm(directory, { recursive: true, force: true }) }
