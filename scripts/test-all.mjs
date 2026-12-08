// npm test: L0 (reglas, secretos, tipos) y L1 (unitarias) de todos los paquetes.
// Los paquetes que necesitan Chromium se saltan con --no-browser.
import { spawnSync } from 'node:child_process'
import { packages, requireNode24 } from './packages.mjs'

requireNode24()
const noBrowser = process.argv.includes('--no-browser')
const steps = [
  ['reglas propias', 'node', ['scripts/check-rules.mjs']],
  ['secretos', 'node', ['scripts/check-secrets.mjs']],
  ['imágenes', 'node', ['scripts/check-images.mjs']],
]
for (const p of packages) {
  if (p.needsBrowser && noBrowser) continue
  if (p.check) steps.push([`${p.dir} · tipos`, 'npm', ['run', 'check', '--prefix', p.dir]])
  if (p.dir === 'apps/web') steps.push([`${p.dir} · compilación`, 'npm', ['run', 'build', '--prefix', p.dir]])
  if (p.test) steps.push([`${p.dir} · pruebas`, 'npm', ['test', '--prefix', p.dir]])
}
const failed = []
for (const [name, cmd, argv] of steps) {
  console.log(`\n=== ${name}`)
  const r = spawnSync(cmd, argv, { stdio: 'inherit' })
  if (r.status !== 0) failed.push(name)
}
console.log(failed.length ? `\nFallan: ${failed.join(', ')}` : `\nTodo en verde (${steps.length} pasos).`)
process.exitCode = failed.length ? 1 : 0
