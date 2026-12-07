import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const validPath = /^(?:src\/[a-zA-Z0-9_-]+\.(?:jsx|js|css)|test\/app\.test\.js)$/
const validInput = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}\.(?:pdf|png|jpe?g|gif|webp|xlsx?|ods|csv|tsv|txt|md)$/i
const main = `import React from 'react'; import { createRoot } from 'react-dom/client'; import App from './src/App.jsx';
createRoot(document.getElementById('root')).render(React.createElement(App));`
const html = (js, css) => '<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
  '<title>Vista de proyecto · Nexo</title><style>' + css + '</style></head><body><div id="root"></div><script>' + js + '</script></body></html>'

function testBundle(path, workdir) {
  return new Promise((resolve, reject) => {
    const reporter = fileURLToPath(new URL('./test-reporter.mjs', import.meta.url))
    const child = spawn(process.execPath, ['--test', '--test-reporter=' + reporter, path], {
      cwd: workdir, env: { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: workdir, NODE_ENV: 'test' },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = '', stderr = '', size = 0
    const timer = setTimeout(() => child.kill('SIGKILL'), 10_000)
    function collect(data, report) {
      size += Buffer.byteLength(data)
      if (size > 65_536) { child.kill('SIGKILL'); return }
      if (report) stdout += data
      else stderr += data
    }
    child.stdout.setEncoding('utf8').on('data', data => collect(data, true))
    child.stderr.setEncoding('utf8').on('data', data => collect(data, false))
    child.once('error', error => { clearTimeout(timer); reject(error) })
    child.once('close', code => {
      clearTimeout(timer)
      const marker = /^NEXO_TEST_FAILURES (\[.*\])\n?$/m.exec(stdout)
      const failures = marker ? JSON.parse(marker[1]) : []
      resolve({ ok: code === 0 && !!marker && /(?:^|\n)# pass [1-9]\d*(?:\n|$)/.test(stdout),
        logs: stdout.replace(/^NEXO_TEST_FAILURES .*\n?/m, '') + stderr, failures })
    })
  })
}

export async function writeInputs(attachments, workdir) {
  if (!Array.isArray(attachments) || attachments.length > 5) throw Error('Adjuntos no válidos.')
  const files = attachments.map(({ name, data }) => {
    if (typeof name !== 'string' || !validInput.test(name) || typeof data !== 'string') throw Error('Adjunto no válido.')
    const bytes = Buffer.from(data, 'base64')
    if (!bytes.length || bytes.toString('base64') !== data) throw Error('Adjunto no válido.')
    return { name, bytes }
  })
  if (files.reduce((sum, file) => sum + file.bytes.length, 0) > 70 * 1024) throw Error('Adjuntos demasiado grandes.')
  if (!files.length) return
  const target = join(workdir, 'inputs')
  await mkdir(target)
  for (const { name, bytes } of files) await writeFile(join(target, name), bytes, { flag: 'wx', mode: 0o400 })
}

export async function buildProject(files, workdir, modules, progress = () => {}) {
  const entries = Object.entries(files ?? {})
  if (entries.length > 12 || !Object.hasOwn(files ?? {}, 'src/App.jsx') || !Object.hasOwn(files ?? {}, 'test/app.test.js') ||
      entries.some(([path, source]) => !validPath.test(path) || typeof source !== 'string' || !source.trim()) ||
      Buffer.byteLength(JSON.stringify(files)) > 24_000) throw Error('Árbol de proyecto no válido.')
  for (const [path, source] of entries) {
    const file = join(workdir, path)
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, source, { flag: 'wx' })
  }
  await writeFile(join(workdir, 'main.jsx'), main, { flag: 'wx' })
  const require = createRequire(join(dirname(modules), 'package.json'))
  const { build } = require('esbuild')
  const options = { absWorkingDir: workdir, bundle: true, nodePaths: [modules], logLevel: 'silent', jsx: 'automatic' }
  progress('Archivos escritos. Compilando React sin red.')
  let bundled
  try {
    bundled = await build({ ...options, entryPoints: ['main.jsx'], platform: 'browser', minify: true, write: false, outdir: 'dist',
      define: { 'process.env.NODE_ENV': '"production"' }, supported: { 'inline-script': true, 'inline-style': true } })
    await build({ ...options, entryPoints: ['test/app.test.js'], platform: 'node', format: 'cjs', outfile: 'test.cjs' })
  } catch (error) {
    return { ok: false, logs: error.errors?.map(item => [item.location?.file, item.text].filter(Boolean).join(': ')).join('\n').slice(0, 4000) || 'Error de compilación.' }
  }
  progress('Compilación lista. Ejecutando las pruebas unitarias.')
  const tests = await testBundle(join(workdir, 'test.cjs'), workdir)
  if (!tests.ok) return { ok: false, logs: tests.logs.slice(0, 4000) || 'Las pruebas no terminaron.', failures: tests.failures }
  const js = bundled.outputFiles.find(file => file.path.endsWith('.js'))?.text
  const css = bundled.outputFiles.find(file => file.path.endsWith('.css'))?.text ?? ''
  if (!js || /<\/script/i.test(js) || /<\/style/i.test(css)) return { ok: false, logs: 'No se pudo incrustar el bundle de forma segura.' }
  const output = html(js, css)
  if (Buffer.byteLength(output) > 350_000) return { ok: false, logs: 'La vista previa supera el límite de tamaño.' }
  return { ok: true, html: output, logs: tests.logs.slice(0, 4000) }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const trace = /^00-([a-f0-9]{32})-([a-f0-9]{16})-01$/.exec(process.env.NEXO_TRACE_PARENT ?? '')
  const project = process.env.NEXO_TRACE_PROJECT ?? ''
  const missionId = process.env.NEXO_TRACE_MISSION ?? ''
  const uid = process.env.NEXO_TRACE_UID ?? ''
  const seq = Number(process.env.NEXO_TRACE_SEQ ?? '-1')
  const correlated = trace && /^[a-z][a-z0-9-]{4,62}$/.test(project) && /^[a-f0-9]{64}$/.test(missionId) &&
    uid && Number.isSafeInteger(seq) && seq >= 0
  const log = event => {
    if (correlated) console.log(JSON.stringify({ event, missionId, uid, seq, 'logging.googleapis.com/trace': `projects/${project}/traces/${trace[1]}`,
      'logging.googleapis.com/spanId': trace[2] }))
  }
  const pulse = setInterval(() => log('runner.heartbeat'), 5000)
  pulse.unref()
  log('runner.started')
  try {
    const payload = JSON.parse(process.env.NEXO_PROJECT_INPUT ?? '')
    delete process.env.NEXO_PROJECT_INPUT
    if (payload.attachments) await writeInputs(payload.attachments, '/workspace')
    const result = await buildProject(payload.files ?? payload, '/workspace', '/opt/nexo/node_modules', stage => console.log('NEXO_STAGE ' + stage))
    console.log('NEXO_RESULT ' + JSON.stringify(result))
    if (!result.ok) process.exitCode = 1
  } catch {
    console.log('NEXO_RESULT {"ok":false,"logs":"No se pudo preparar el entorno de compilación."}')
    process.exitCode = 1
  } finally {
    clearInterval(pulse)
    log('runner.finished')
  }
}
