// Imágenes: cada archivo de fuera del servicio que su código importa (relativo, sin pruebas) debe estar copiado en su
// Dockerfile. Tanda 1b: la imagen del Runner no arrancaba porque `dates-context.ts` importa
// `packages/contracts/src/dates.ts` y el Dockerfile no lo copiaba.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
// Puntos de entrada: los que el Dockerfile ejecuta. `import type` se borra al cargar y no cuenta.
const images = [{ dockerfile: 'services/runner/Dockerfile', entries: ['services/runner/main.ts', 'services/runner/check-project-bootstrap.ts', 'services/runner/verify-project.ts'] }]
const importRe = /(?:^|\n)\s*(?:import|export)\s(?!type\s)[^'"]*?from\s+['"](\.{1,2}\/[^'"]+)['"]|import\(\s*['"](\.{1,2}\/[^'"]+)['"]\s*\)(?!\.)/g

function copied(dockerfile) {
  const sources = []
  for (const line of readFileSync(join(root, dockerfile), 'utf8').split('\n')) {
    const m = /^COPY\s+(?!--from)(?:--\S+\s+)*(.+)$/.exec(line.trim())
    if (!m) continue
    const parts = m[1].trim().split(/\s+/)
    sources.push(...parts.slice(0, -1).map(p => p.replace(/\/$/, '')))
  }
  return sources
}

const problems = []
for (const image of images) {
  const sources = copied(image.dockerfile)
  const covered = file => sources.some(source => file === source || file.startsWith(source + '/'))
  const seen = new Set(), queue = image.entries.map(entry => join(root, entry))
  while (queue.length) {
    const file = queue.pop()
    if (seen.has(file) || !existsSync(file)) continue
    seen.add(file)
    const rel = relative(root, file)
    if (!covered(rel)) problems.push(`${image.dockerfile}: falta COPY de ${rel}`)
    for (const m of readFileSync(file, 'utf8').matchAll(importRe)) {
      const target = resolve(dirname(file), m[1] ?? m[2])
      if (/\.(?:ts|mts|mjs|js)$/.test(target)) queue.push(target)
    }
  }
}
if (problems.length) { console.error([...new Set(problems)].join('\n')); process.exitCode = 1 }
else console.log('Imágenes: cada importación de fuera del servicio está copiada en su Dockerfile.')
