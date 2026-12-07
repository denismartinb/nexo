import assert from 'node:assert/strict'
import test from 'node:test'
import { PNG } from 'pngjs'
import { visionTiles } from './vision.ts'

test('conserva todos los píxeles de una captura móvil que Vertex rechazaría por superar 8000 px', () => {
  const original = new PNG({ width: 390, height: 8321 })
  for (let y = 0; y < original.height; y++) for (let x = 0; x < original.width; x++) {
    const at = (y * original.width + x) * 4
    original.data.set([x % 256, y % 256, Math.floor(y / 256), 255], at)
  }
  const encoded = PNG.sync.write(original), before = Buffer.from(encoded), tiles = visionTiles(encoded)
  assert.equal(tiles.length, 6)
  assert(encoded.equals(before), 'la captura original no se modifica')
  let rows = 0
  for (const tile of tiles) {
    const image = PNG.sync.read(Buffer.from(tile.data, 'base64'))
    assert(image.height <= 1536 && image.width <= 1536)
    assert.equal(tile.top, rows)
    for (let y = 0; y < image.height; y++) {
      assert(image.data.subarray(y * image.width * 4, (y + 1) * image.width * 4)
        .equals(original.data.subarray((tile.top + y) * original.width * 4, (tile.top + y + 1) * original.width * 4)))
    }
    rows += image.height
  }
  assert.equal(rows, original.height)
})

test('rechaza dimensiones desmesuradas antes de descomprimir', () => {
  const bytes = PNG.sync.write(new PNG({ width: 1, height: 1 }))
  bytes.writeUInt32BE(100_000, 16)
  bytes.writeUInt32BE(100_000, 20)
  assert.throws(() => visionTiles(bytes), /tamaño/)
  assert.throws(() => visionTiles(Buffer.from('no es PNG')), /PNG/)
})
