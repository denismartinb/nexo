import { PNG } from 'pngjs'

const edge = 1536
const maxTiles = 24
const maxPixels = 32_000_000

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
