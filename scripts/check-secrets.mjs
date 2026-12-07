// Escáner de secretos sobre los archivos versionados (L0). Sin dependencias.
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'

const root = new URL('..', import.meta.url).pathname
const PATTERNS = [
  ['clave privada', /-----BEGIN (?:RSA |EC |OPENSSH |)PRIVATE KEY-----/],
  ['cuenta de servicio de Google', /"private_key"\s*:\s*"-----BEGIN/],
  ['clave de API de Google', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['token de GitHub', /\b(?:ghp|gho|ghs|ghu|github_pat)_[0-9A-Za-z_]{30,}\b/],
  ['clave de Anthropic', /\bsk-ant-[0-9A-Za-z_-]{20,}\b/],
  ['clave de AWS', /\bAKIA[0-9A-Z]{16}\b/],
  ['clave de Slack', /\bxox[abprs]-[0-9A-Za-z-]{10,}\b/],
  ['GCP_SA_KEY en claro', /GCP_SA_KEY_B64\s*[=:]\s*['"]?[A-Za-z0-9+/]{100,}/],
]
// Fixtures de prueba que contienen claves falsas a propósito. Añadir aquí solo con motivo.
const ALLOW = [/\.test\.(ts|mjs|js)$/, /^docs\//]
const files = execFileSync('git', ['ls-files', '-z'], { cwd: root }).toString().split('\0').filter(Boolean)
const found = []
for (const f of files) {
  if (ALLOW.some(a => a.test(f))) continue
  let text
  try { if (statSync(root + f).size > 2_000_000) continue; text = readFileSync(root + f, 'utf8') } catch { continue }
  if (text.includes('\0')) continue
  for (const [name, re] of PATTERNS) if (re.test(text)) found.push(`${f}: posible ${name}`)
}
if (found.length) { console.error('Secretos (L0):\n' + found.map(f => '  ✗ ' + f).join('\n')); process.exitCode = 1 }
else console.log(`Secretos: ${files.length} archivos versionados sin secretos.`)
