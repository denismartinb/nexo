import assert from 'node:assert/strict'
import test from 'node:test'
import { PNG } from 'pngjs'
import { projectScreenshot, visionTiles } from './vision.ts'
import { screenshotLimits, validScreenshot } from '../projects/screenshot.mjs'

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
  assert.throws(() => projectScreenshot(bytes), /tamaño/)
  assert.throws(() => projectScreenshot(Buffer.from('no es PNG')), /PNG/)
})

test('la vista previa de entrega conserva toda una página larga sin relajar el límite PNG del receptor', () => {
  const image = new PNG({ width: 1440, height: 6844 })
  image.data.fill(255)
  // Distinct corners prove resizing, not cropping the top or bottom of the page.
  image.data.set([255, 0, 0, 255], 0)
  image.data.set([0, 0, 255, 255], image.data.length - 4)
  const original = PNG.sync.write(image), before = Buffer.from(original)
  assert.equal(validScreenshot(original), false, 'la captura completa supera los 8 Mi píxeles')
  const result = projectScreenshot(original), preview = PNG.sync.read(result)
  assert(validScreenshot(result), 'acepta el validador real del backend, sin cambiar sus límites')
  assert(preview.width * preview.height <= screenshotLimits.maxPixels)
  assert(Math.abs(preview.width / preview.height - image.width / image.height) < 0.001)
  assert.deepEqual([...preview.data.subarray(0, 4)], [255, 0, 0, 255])
  assert.deepEqual([...preview.data.subarray(-4)], [0, 0, 255, 255])
  assert(original.equals(before), 'la captura original de revisión sigue intacta')
})

test('las capturas que ya acepta el receptor no se vuelven a codificar', () => {
  const original = PNG.sync.write(new PNG({ width: 5, height: 5 }))
  assert.strictEqual(projectScreenshot(original), original)
})
