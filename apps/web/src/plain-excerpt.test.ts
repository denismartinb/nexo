import test from 'node:test'
import assert from 'node:assert/strict'
import { plainExcerpt } from './rich-content.ts'

test('el extracto del informe conserva el texto, no Markdown ni destinos de enlaces', () => {
  assert.equal(plainExcerpt('A 7 de diciembre **no se juega ninguna final**. El __Valencia__ ganó por **3–1**. [Fuente](https://example.com/interno)'),
    'A 7 de diciembre no se juega ninguna final. El Valencia ganó por 3–1. Fuente')
})

test('las tarjetas acotan el texto por palabras y no muestran código ni tablas', () => {
  const source = '## Tu encargo\n\nUn resumen breve para revisar sin leer todas las instrucciones internas.\n```json\n{"interno":true}\n```\n| A | B |\n| --- | --- |\n| 1 | 2 |'
  const excerpt = plainExcerpt(source, 42)
  assert.equal(excerpt, 'Tu encargo Un resumen breve para revisar…')
  assert.ok(excerpt.length <= 42)
})
