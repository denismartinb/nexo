// npm run audit: vulnerabilidades altas o críticas en las dependencias de producción de cada paquete (L0).
import { spawnSync } from 'node:child_process'
import { packages } from './packages.mjs'

const bad = []
for (const p of packages) {
  const r = spawnSync('npm', ['audit', '--omit=dev', '--audit-level=high', '--json', '--prefix', p.dir], { encoding: 'utf8' })
  let v = {}
  try { v = JSON.parse(r.stdout).metadata?.vulnerabilities ?? {} } catch { bad.push(`${p.dir}: npm audit no respondió`); continue }
  const n = (v.high ?? 0) + (v.critical ?? 0)
  console.log(`${p.dir}: ${n ? `✗ ${v.high ?? 0} altas, ${v.critical ?? 0} críticas` : 'sin altas ni críticas'}`)
  if (n) bad.push(p.dir)
}
process.exitCode = bad.length ? 1 : 0
