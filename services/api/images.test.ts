import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Images } from './images.ts'

const thread = '7158861e-79d8-4fc2-94d3-d56670a429a9'
const image = '4498c2ad-856b-42cf-9bad-e7b60243e7af'
const bytes = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII=', 'base64')
const key = 'workspaces/images/' + thread + '/' + image + '.png'
const model = 'gemini-2.5-flash-image'
const response = (...parts: unknown[]) => ({ candidates: [{ content: { parts } }] })
const png = { inlineData: { mimeType: 'image/png', data: bytes.toString('base64') } }

test('Gemini recibe solo la descripción en Bélgica y el PNG se guarda de forma inmutable y privada', async () => {
  let stored = false
  const objects = {
    async putBytes(name: string, data: Buffer, type: string, generation: string) {
      assert.deepEqual([name, data, type, generation], [key, bytes, 'image/png', '0'])
      stored = true
      return '1'
    },
    async readBytes(name: string) { assert.equal(name, key); return bytes },
  }
  const auth = { request: async (options: { url: string; data: unknown }) => {
    assert.equal(options.url, 'https://europe-west1-aiplatform.googleapis.com/v1/projects/mov-dev19/locations/europe-west1/publishers/google/models/gemini-2.5-flash-image:generateContent')
    assert.deepEqual(options.data, { contents: [{ role: 'user', parts: [{ text: 'Una taza' }] }],
      generationConfig: { responseModalities: ['IMAGE'] } })
    return { data: response({ text: 'Una taza.' }, png) }
  } }
  const images = new Images('mov-dev19', model, objects, auth)
  assert.equal(images.available, true)
  await images.generate(thread, image, '  Una taza  ')
  assert.ok(stored)
  assert.deepEqual(await images.read(thread, image), bytes)
})

test('Sin modelo la generación queda desactivada y las respuestas sin un único PNG válido no se guardan', async () => {
  const objects = { async putBytes(): Promise<string> { assert.fail('No se debe escribir') }, async readBytes() { return bytes } }
  const auth = { request: async () => { assert.fail('No se debe invocar Vertex') } }
  const disabled = new Images('mov-dev19', undefined, objects, auth)
  assert.equal(disabled.available, false)
  await assert.rejects(disabled.generate(thread, image, 'Una taza'), { status: 503 })
  for (const data of [
    response({ text: 'Sin imagen.' }), response(png, png),
    response({ inlineData: { ...png.inlineData, mimeType: 'image/jpeg' } }),
    response({ inlineData: { ...png.inlineData, data: 'YWJjZA==' } }),
  ]) {
    const enabled = new Images('mov-dev19', model, objects, { request: async () => ({ data }) })
    await assert.rejects(enabled.generate(thread, image, 'Una taza'), { status: 502 })
  }
})
