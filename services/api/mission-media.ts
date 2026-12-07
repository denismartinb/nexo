import { lookup } from 'node:dns/promises'
import { request } from 'node:https'
import { imageSize } from 'image-size'
import { Problem } from './mission.ts'
import { monitorUrl, publicAddress } from './monitor.ts'
import { publicHttpsRedirect } from './outbound-policy.ts'

const imageTypes = new Map([['png', 'image/png'], ['jpg', 'image/jpeg'], ['webp', 'image/webp']])

export function checkedImage(data: Buffer, declaredType: string) {
  if (data.length > 2_000_000) throw new Problem(413, 'La imagen supera el límite de 2 MB.')
  try {
    // Se descartan contenedores, SVG y formatos de archivo antes de invocar el parser.
    const signature = data.subarray(0, 12)
    const allowed = signature.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) ||
      signature[0] === 255 && signature[1] === 216 && signature[2] === 255 ||
      signature.toString('ascii', 0, 4) === 'RIFF' && signature.toString('ascii', 8, 12) === 'WEBP'
    if (!allowed) throw new Error('Formato no admitido')
    const image = imageSize(data)
    const type = imageTypes.get(image.type ?? '')
    if (!type || type !== declaredType || !image.width || !image.height || image.width > 8000 || image.height > 8000 || image.width * image.height > 16_000_000) throw new Error('Imagen no admitida')
    return { data, type }
  } catch { throw new Problem(422, 'Solo se admiten imágenes PNG, JPEG o WebP de hasta 16 megapíxeles.') }
}

/** No sigue una redirección sin validar de nuevo el DNS y fijar su IP pública. */
export async function missionImage(value: string, hops = 0, signal = AbortSignal.timeout(7000)): Promise<{ data: Buffer; type: string }> {
  if (value.length > 2048 || hops > 3) throw new Problem(422, 'URL de imagen no admitida.')
  let url: URL
  try { url = monitorUrl(value) } catch { throw new Problem(422, 'Se requiere una URL HTTPS pública.') }
  const addresses = await Promise.race([lookup(url.hostname, { all: true, family: 4 }), new Promise<never>((_, reject) => {
    if (signal.aborted) reject(signal.reason)
    else signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  })])
  if (!addresses.length || addresses.some(entry => !publicAddress(entry.address))) throw new Problem(422, 'Destino de imagen no admitido.')
  return new Promise((resolve, reject) => {
    const req = request(url, { signal, family: 4, agent: false, lookup: (_host, _options, callback) => callback(null, addresses[0].address, 4),
      headers: { Accept: 'image/png,image/jpeg,image/webp', 'User-Agent': 'NexoImage/1.0' } }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode ?? 0) && res.headers.location) {
        res.destroy()
        try { void missionImage(publicHttpsRedirect(url, res.headers.location).href, hops + 1, signal).then(resolve, reject) }
        catch { reject(new Problem(422, 'Redirección de imagen no admitida.')) }
        return
      }
      const type = res.headers['content-type']?.split(';')[0].trim().toLowerCase() ?? ''
      if (res.statusCode !== 200 || ![...imageTypes.values()].includes(type)) { res.destroy(); reject(new Problem(422, 'El origen no devolvió una imagen admitida.')); return }
      const chunks: Buffer[] = []
      let size = 0
      res.on('error', reject)
      res.on('data', (chunk: Buffer) => { size += chunk.length; if (size > 2_000_000) res.destroy(new Problem(413, 'La imagen supera el límite de 2 MB.')); else chunks.push(chunk) })
      res.on('end', () => { try { resolve(checkedImage(Buffer.concat(chunks), type)) } catch (error) { reject(error) } })
    })
    req.on('error', reject); req.end()
  })
}
