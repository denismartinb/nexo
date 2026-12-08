import assert from 'node:assert/strict'
import test from 'node:test'
import { richBlocks } from './rich-content.ts'
import { inlineTokens, plainInline } from './rich-inline-text.ts'

test('interpreta el énfasis del texto final y de las vistas previas sin mostrar asteriscos', () => {
  assert.deepEqual(inlineTokens('La **sílaba**: *obriGÁdu*.'), [
    { kind: 'text', text: 'La ' }, { kind: 'strong', text: 'sílaba' }, { kind: 'text', text: ': ' },
    { kind: 'em', text: 'obriGÁdu' }, { kind: 'text', text: '.' },
  ])
  assert.equal(plainInline('**Dacia Spring**. *Datos consultados en diciembre.*'), 'Dacia Spring. Datos consultados en diciembre.')
})

test('reconoce el vídeo servido por una misión', () => {
  const url = '/v1/missions/m123/videos/' + 'a'.repeat(64)
  assert.deepEqual(richBlocks(`![Vídeo](${url})`), [{ kind: 'video', alt: 'Vídeo', url }])
})

test('interpreta la negrita dentro del énfasis sin borrar asteriscos literales', () => {
  const text = 'Actúa *(o en representación de **[entidad]**)*, con 2 * 3 copias.'
  assert.deepEqual(inlineTokens(text), [
    { kind: 'text', text: 'Actúa ' }, { kind: 'em', text: '(o en representación de **[entidad]**)' },
    { kind: 'text', text: ', con 2 * 3 copias.' },
  ])
  assert.equal(plainInline(text), 'Actúa (o en representación de [entidad]), con 2 * 3 copias.')
})

test('reconoce separadores y citas en el contenido de un entregable', () => {
  assert.deepEqual(richBlocks('---\n> Saldo a cierre'), [{ kind: 'rule' }, { kind: 'quote', text: 'Saldo a cierre' }])
})

test('distingue cabeceras y tablas de texto ordinario con barras', () => {
  assert.deepEqual(richBlocks('## Resumen\n| Uno | Dos |\n| --- | :---: |\n| A | B |\nA | B | C'), [
    { kind: 'heading', text: 'Resumen' },
    { kind: 'table', headings: ['Uno', 'Dos'], rows: [['A', 'B']] },
    { kind: 'paragraph', text: 'A | B | C' },
  ])
})

test('mantiene el HTML sin procesar como texto', () => {
  assert.deepEqual(richBlocks('<img src=x>'), [{ kind: 'paragraph', text: '<img src=x>' }])
})

test('separa listas, imágenes y código sin interpretar tablas dentro de código', () => {
  assert.deepEqual(richBlocks('- Uno\n- Dos\n1. Primero\n2. Segundo\n![Referencia](https://example.com/a.png)\n```js\n| código | no tabla |\n```'), [
    { kind: 'list', ordered: false, items: ['Uno', 'Dos'] },
    { kind: 'list', ordered: true, items: ['Primero', 'Segundo'] },
    { kind: 'image', alt: 'Referencia', url: 'https://example.com/a.png' },
    { kind: 'code', language: 'js', text: '| código | no tabla |' },
  ])
})

test('admite imágenes generadas de misión y descarta rutas arbitrarias', () => {
  const sha = 'a'.repeat(64)
  assert.deepEqual(richBlocks(`![Infografía IA](/v1/missions/m123/images/${sha})\n![Mala](/etc/passwd)`), [
    { kind: 'image', alt: 'Infografía IA', url: `/v1/missions/m123/images/${sha}` },
    { kind: 'paragraph', text: '![Mala](/etc/passwd)' },
  ])
})
