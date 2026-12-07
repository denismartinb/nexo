import { readFileSync, existsSync, readdirSync } from 'node:fs'
import { resolve, dirname, extname } from 'node:path'

// Only the product import graph and its stories; demo/legacy CSS is independent.
const root = resolve('src'), seen = new Set(), issues = []
const tokens = new Set(['brisa/tokens.css', 'brisa/tokens-noche.css', 'brisa/tokens-v2.css'].map(file => resolve(root, file)))
function visit(file) {
  if (seen.has(file) || !file.startsWith(root + '/') || !/\.(css|tsx?|jsx?)$/.test(file)) return
  seen.add(file)
  const source = readFileSync(file, 'utf8')
  const clean = source.replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ' '))
    .replace(/^\s*\/\/.*$/gm, '')
  if (!tokens.has(file)) clean.split('\n').forEach((line, index) => {
    if (line.includes('backdrop-filter') && !file.endsWith('/glass.css')) issues.push(file.slice(root.length + 1) + ':' + (index + 1) + ' — el vidrio debe estar en glass.css')
    if (/(?:#[\da-f]{3,8}\b|\brgba?\s*\()/i.test(line)) issues.push(file.slice(root.length + 1) + ':' + (index + 1) + ' — el color debe estar en tokens.css o tokens-noche.css')
  })
  for (const match of source.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*|@import\s*)['"](\.[^'"]+)['"]/g)) {
    const base = resolve(dirname(file), match[1])
    const next = [base, ...['.ts', '.tsx', '.css', '/index.ts', '/index.tsx'].map(suffix => base + suffix)].find(path => existsSync(path) && extname(path))
    if (next) visit(next)
  }
}
function stories(folder) {
  for (const item of readdirSync(folder, { withFileTypes: true })) {
    const file = resolve(folder, item.name)
    if (item.isDirectory()) stories(file)
    else if (/\.stories\.tsx?$/.test(file)) visit(file)
  }
}
visit(resolve(root, 'main.tsx')); stories(root)
if (issues.length) { console.error(issues.join('\n')); process.exitCode = 1 }
else console.log('Color: producto y Stories usan solo los dos archivos de tokens (' + seen.size + ' módulos).')
