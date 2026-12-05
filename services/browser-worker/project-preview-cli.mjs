import { Buffer } from 'node:buffer'
import { inspectProject } from './project-preview.mjs'

try {
  const parts = []
  let size = 0
  for await (const part of process.stdin) {
    size += part.length
    if (size > 750_000) throw Error()
    parts.push(part)
  }
  const input = JSON.parse(Buffer.concat(parts).toString('utf8'))
  const result = await inspectProject(input)
  console.log(JSON.stringify(result))
  if (!result.ok) process.exitCode = 1
} catch {
  console.error('El operador aislado no pudo ejecutar la vista previa.')
  process.exitCode = 1
}
