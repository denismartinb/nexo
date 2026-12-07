import { test } from 'node:test'
import assert from 'node:assert/strict'
import { photoCrop, prepareAvatar } from './brisa/avatar-photo.ts'

test('la foto de perfil recorta al centro en ambas orientaciones', () => {
  assert.deepEqual(photoCrop(400, 300), { x: 50, y: 0, size: 300 })
  assert.deepEqual(photoCrop(300, 400), { x: 0, y: 50, size: 300 })
  assert.deepEqual(photoCrop(256, 256), { x: 0, y: 0, size: 256 })
})

test('rechaza archivos demasiado grandes y formatos no admitidos antes de decodificar', async () => {
  await assert.rejects(prepareAvatar(new File(['<svg/>'], 'perfil.svg', { type: 'image/svg+xml' })), /JPEG, PNG o WebP/)
  await assert.rejects(prepareAvatar(new File([new Uint8Array(5 * 1024 * 1024 + 1)], 'perfil.jpg', { type: 'image/jpeg' })), /5 MiB/)
})
