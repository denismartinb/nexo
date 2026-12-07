// npm run setup: instala todos los paquetes con su lockfile y compila lo que otros consumen.
// Uso: npm run setup [-- --only=services/api,apps/web] [-- --skip-build]
import { spawnSync } from 'node:child_process'
import { packages, requireNode24 } from './packages.mjs'

requireNode24()
const args = process.argv.slice(2)
const only = args.find(a => a.startsWith('--only='))?.slice(7).split(',')
const skipBuild = args.includes('--skip-build')
const run = (cmd, argv) => {
  const r = spawnSync(cmd, argv, { stdio: 'inherit' })
  if (r.status !== 0) { console.error(`Falló: ${cmd} ${argv.join(' ')}`); process.exit(r.status ?? 1) }
}
const selected = packages.filter(p => !only || only.includes(p.dir))
for (const p of selected) {
  console.log(`\n· Instalando ${p.dir}`)
  run('npm', ['ci', '--prefix', p.dir, '--no-audit', '--no-fund'])
}
if (!skipBuild) for (const p of selected.filter(p => p.build)) {
  console.log(`\n· Compilando ${p.dir}`)
  run('npm', ['run', 'build', '--prefix', p.dir])
}
console.log(`\nListo: ${selected.length} paquetes instalados. Siguiente: npm test`)
