import { readFile, readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const source = fileURLToPath(new URL('../src/', import.meta.url))
const files = (await readdir(source, { recursive: true })).filter(file => /\.(tsx?|jsx?|css)$/.test(file))
const oversized = []
for (const file of files) {
  const contents = await readFile(source + file, 'utf8')
  const lines = contents.trimEnd().split('\n').length
  if (lines > 300) oversized.push(`${file}: ${lines} líneas`)
}
if (oversized.length) { console.error('Divide estos archivos:\n' + oversized.join('\n')); process.exitCode = 1 }
else console.log('Estructura: todos los archivos de código tienen como máximo 300 líneas.')
