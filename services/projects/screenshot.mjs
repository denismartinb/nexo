import { crc32, inflateSync } from 'node:zlib'

const signature = Buffer.from('89504e470d0a1a0a', 'hex')
const maxBytes = 16 * 1024 * 1024
const maxSide = 16_384
const maxPixels = 8 * 1024 * 1024
export const screenshotLimits = Object.freeze({ maxBytes, maxSide, maxPixels })

export function validScreenshot(png) {
  if (!Buffer.isBuffer(png) || png.length > maxBytes || !png.subarray(0, 8).equals(signature)) return false
  let stride = 0, height = 0, ended = false
  const parts = []
  for (let at = 8; at < png.length;) {
    if (png.length - at < 12) return false
    const size = png.readUInt32BE(at)
    const end = at + 8 + size
    if (end + 4 > png.length || crc32(png.subarray(at + 4, end)) !== png.readUInt32BE(end)) return false
    const type = png.toString('latin1', at + 4, at + 8)
    const data = png.subarray(at + 8, end)
    if (at === 8) {
      if (type !== 'IHDR' || size !== 13) return false
      const width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      if (!width || !height || width > maxSide || height > maxSide || width * height > maxPixels ||
        data[8] !== 8 || ![2, 6].includes(data[9]) || data[10] || data[11] || data[12]) return false
      stride = 1 + width * (data[9] === 2 ? 3 : 4)
    } else if (type === 'IDAT') {
      if (parts.length >= 4096) return false
      parts.push(data)
    } else if (type === 'IEND' && !size && end + 4 === png.length) {
      ended = true
    } else return false
    at = end + 4
  }
  if (!ended || !parts.length) return false
  const compressed = Buffer.concat(parts)
  const expected = stride * height
  try {
    const { buffer: pixels, engine } = inflateSync(compressed, { maxOutputLength: expected, info: true })
    if (pixels.length !== expected || engine.bytesWritten !== compressed.length) return false
    for (let row = 0; row < expected; row += stride) if (pixels[row] > 4) return false
    return true
  } catch {
    return false
  }
}
