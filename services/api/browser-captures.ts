import type { BrowserView } from './browser.ts'
import { Problem } from './mission.ts'
import type { GcsSiteObjects } from './site-release.ts'

export async function persistBrowserCapture(
  objects: Pick<GcsSiteObjects, 'put'>,
  id: string,
  frame: Pick<BrowserView, 'revision' | 'jpeg'>,
) {
  if (!/^[a-f0-9]{64}$/.test(id) || !Number.isSafeInteger(frame.revision) || frame.revision < 1 ||
    !frame.jpeg || !/^[A-Za-z0-9+/]+={0,2}$/.test(frame.jpeg)) return
  const image = Buffer.from(frame.jpeg, 'base64')
  if (image[0] !== 0xff || image[1] !== 0xd8 || image[2] !== 0xff) return
  try { await objects.put(`captures/${id}/${frame.revision}.jpeg.b64`, frame.jpeg, 'text/plain; charset=us-ascii', '0') }
  catch (error) { if (!(error instanceof Problem && error.status === 409)) throw error }
}
