import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Images } from './images.ts'

const thread = '7158861e-79d8-4fc2-94d3-d56670a429a9'
const image = '4498c2ad-856b-42cf-9bad-e7b60243e7af'
const bytes = Buffer.from([0xff, 0xd8, 0xff, 0xd9])
const key = 'workspaces/images/' + thread + '/' + image + '.jpg'

test('Imagen recibe solo la descripción en us-central1 y el JPEG se guarda de forma inmutable y privada', async () => {
  let stored = false
  const objects = {
    async putBytes(name: string, data: Buffer, type: string, generation: string) {
      assert.deepEqual([name, data, type, generation], [key, bytes, 'image/jpeg', '0'])
      stored = true
      return '1'
    },
    async readBytes(name: string) { assert.equal(name, key); return bytes },
  }
  const auth = { request: async (options: { url: string; data: unknown }) => {
    assert.equal(options.url, 'https://us-central1-aiplatform.googleapis.com/v1/projects/mov-dev19/locations/us-central1/publishers/google/models/imagen-4.0-generate-001:predict')
    assert.deepEqual(options.data, { instances: [{ prompt: 'Una taza' }], parameters: { sampleCount: 1, outputOptions: { mimeType: 'image/jpeg' } } })
    return { data: { predictions: [{ mimeType: 'image/jpeg', bytesBase64Encoded: bytes.toString('base64') }] } }
  } }
  const images = new Images('mov-dev19', 'imagen-4.0-generate-001', objects, auth)
  assert.equal(images.available, true)
  await images.generate(thread, image, '  Una taza  ')
  assert.ok(stored)
  assert.deepEqual(await images.read(thread, image), bytes)
})

test('Imagen queda desactivado sin modelo y descarta respuestas no JPEG antes de guardar', async () => {
  const objects = { async putBytes(): Promise<string> { assert.fail('No se debe escribir') }, async readBytes() { return bytes } }
  const auth = { request: async () => ({ data: { predictions: [{ mimeType: 'image/jpeg', bytesBase64Encoded: 'YWJjZA==' }] } }) }
  const disabled = new Images('mov-dev19', undefined, objects, auth)
  assert.equal(disabled.available, false)
  await assert.rejects(disabled.generate(thread, image, 'Una taza'), { status: 503 })
  const enabled = new Images('mov-dev19', 'imagen-4.0-generate-001', objects, auth)
  await assert.rejects(enabled.generate(thread, image, 'Una taza'), { status: 502 })
})
