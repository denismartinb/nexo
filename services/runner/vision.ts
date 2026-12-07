import { PNG } from 'pngjs'
import { screenshotLimits, validScreenshot } from '../projects/screenshot.mjs'

const edge = 1536
const maxTiles = 24
const maxPixels = 32_000_000

/** A bounded full-page delivery preview; review still uses the untouched original. */
export function projectScreenshot(bytes: Buffer) {
  if (validScreenshot(bytes)) return bytes
  if (bytes.length < 33 || bytes.length > 4 * 1024 * 1024 ||
      !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
      bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR') {
    throw new Error('Captura PNG no válida.')
  }
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20)
  if (!width || !height || width * height > maxPixels) throw new Error('La captura supera el tamaño de revisión.')
  const scale = Math.min(1, Math.sqrt(screenshotLimits.maxPixels / (width * height)),
    screenshotLimits.maxSide / width, screenshotLimits.maxSide / height)
  const image = PNG.sync.read(bytes)
  const preview = new PNG({ width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) })
  // Bilinear resampling preserves the whole page and avoids nearest-neighbour text aliasing.
  for (let y = 0; y < preview.height; y++) for (let x = 0; x < preview.width; x++) {
    const sx = preview.width === 1 ? 0 : x * (width - 1) / (preview.width - 1)
    const sy = preview.height === 1 ? 0 : y * (height - 1) / (preview.height - 1)
    const left = Math.floor(sx), top = Math.floor(sy), dx = sx - left, dy = sy - top
    const a = (top * width + left) * 4, b = (top * width + Math.min(left + 1, width - 1)) * 4
    const c = (Math.min(top + 1, height - 1) * width + left) * 4
    const d = (Math.min(top + 1, height - 1) * width + Math.min(left + 1, width - 1)) * 4
    for (let channel = 0; channel < 4; channel++) preview.data[(y * preview.width + x) * 4 + channel] = Math.round(
      (image.data[a + channel] * (1 - dx) + image.data[b + channel] * dx) * (1 - dy) +
      (image.data[c + channel] * (1 - dx) + image.data[d + channel] * dx) * dy)
  }
  const encoded = PNG.sync.write(preview)
  if (!validScreenshot(encoded)) throw new Error('No se pudo preparar la captura de entrega.')
  return encoded
}

/** Keep the original screenshot intact; only tile the model's copy, at full resolution. */
export function visionTiles(bytes: Buffer) {
  if (bytes.length < 33 || bytes.length > 4 * 1024 * 1024 ||
      !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
      bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR') {
    throw new Error('Captura PNG no válida.')
  }
  const width = bytes.readUInt32BE(16), height = bytes.readUInt32BE(20)
  const columns = Math.ceil(width / edge), rows = Math.ceil(height / edge)
  if (!width || !height || width * height > maxPixels || columns * rows > maxTiles) {
    throw new Error('La captura supera el tamaño de revisión.')
  }
  // Check dimensions before decoding to bound allocation even for a compressed image.
  const image = PNG.sync.read(bytes)
  const tiles: { data: string; left: number; top: number; width: number; height: number }[] = []
  for (let top = 0; top < height; top += edge) for (let left = 0; left < width; left += edge) {
    const tile = new PNG({ width: Math.min(edge, width - left), height: Math.min(edge, height - top) })
    for (let y = 0; y < tile.height; y++) {
      const start = ((top + y) * width + left) * 4
      image.data.copy(tile.data, y * tile.width * 4, start, start + tile.width * 4)
    }
    tiles.push({ data: PNG.sync.write(tile).toString('base64'), left, top, width: tile.width, height: tile.height })
  }
  return tiles
}
