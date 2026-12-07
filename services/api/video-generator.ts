import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { GoogleAuth } from 'google-auth-library'

export type VideoPhoto = { mimeType: string; data: string }
export interface VideoGenerator {
  generate(goal: string, photos: VideoPhoto[], signal?: AbortSignal): Promise<Buffer>
}

const ffmpeg = promisify(execFile)
const maxBytes = 15 * 1024 * 1024
export function isMp4(data: Buffer) {
  return data.length > 32 && data.length <= maxBytes &&
    data.toString('ascii', 4, 8) === 'ftyp' && data.includes(Buffer.from('moov')) && data.includes(Buffer.from('mdat'))
}

export class VertexVideoGenerator implements VideoGenerator {
  private project: string
  private auth: GoogleAuth
  constructor({ project, auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' }) }: { project: string; auth?: GoogleAuth }) {
    this.project = project
    this.auth = auth
  }

  private async clip(photo: VideoPhoto, goal: string, signal: AbortSignal) {
    const client = await this.auth.getClient()
    const model = `projects/${this.project}/locations/us-central1/publishers/google/models/veo-3.1-generate-001`
    const request = <T>(method: string, data: unknown) => client.request<T>({
      url: 'https://us-central1-aiplatform.googleapis.com/v1/' + model + ':' + method,
      method: 'POST', data, signal, timeout: 20_000, retry: false,
    })
    const { data: operation } = await request<{ name: string }>('predictLongRunning', {
      instances: [{ prompt: 'Animate this reference photo with gentle camera movement. Preserve the subject of the image. Direction: ' + goal.slice(0, 700),
        image: { bytesBase64Encoded: photo.data, mimeType: photo.mimeType } }],
      parameters: { sampleCount: 1, durationSeconds: 4, generateAudio: false, resolution: '720p' },
    })
    for (;;) {
      await delay(5000, undefined, { signal })
      const { data } = await request<{ done?: boolean; response?: { videos?: { bytesBase64Encoded?: string }[] } }>(
        'fetchPredictOperation', { operationName: operation.name })
      if (!data.done) continue
      const video = Buffer.from(data.response?.videos?.[0]?.bytesBase64Encoded ?? '', 'base64')
      if (!isMp4(video)) throw new Error('Vertex no devolvió un vídeo reproducible.')
      return video
    }
  }

  async generate(goal: string, photos: VideoPhoto[], signal?: AbortSignal) {
    if (!photos.length) throw new Error('Faltan fotos para el vídeo.')
    signal?.throwIfAborted()
    let clips: Buffer[] | undefined
    if (photos.every(photo => ['image/png', 'image/jpeg'].includes(photo.mimeType))) {
      const stop = new AbortController()
      const deadline = AbortSignal.any([stop.signal, AbortSignal.timeout(105_000), ...(signal ? [signal] : [])])
      try { clips = await Promise.all(photos.map(photo => this.clip(photo, goal, deadline))) }
      catch { signal?.throwIfAborted() }
      finally { stop.abort() }
    }
    const directory = await mkdtemp(join(tmpdir(), 'nexo-video-'))
    try {
      const seconds = Number(/\b(\d{1,3})\s*(?:s\b|segundos?\b)/i.exec(goal)?.[1] ?? 12)
      const duration = Math.max(3 * photos.length, Math.min(60, seconds)) / photos.length
      const frames = Math.round(duration * 24)
      const args = ['-hide_banner', '-loglevel', 'error', '-y', '-filter_complex_threads', '1']
      const filters = []
      for (const [i, photo] of photos.entries()) {
        const input = join(directory, 'input-' + i)
        await writeFile(input, clips?.[i] ?? Buffer.from(photo.data, 'base64'))
        args.push('-threads', '1', ...(clips ? ['-stream_loop', '-1'] : []), '-i', input)
        const fit = 'scale=768:432:force_original_aspect_ratio=decrease,pad=768:432:(ow-iw)/2:(oh-ih)/2,setsar=1'
        const motion = clips ? `fps=24,trim=end_frame=${frames}` :
          `zoompan=z='1+0.12*on/${frames}':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=${frames}:s=768x432:fps=24`
        filters.push(`[${i}:v]${fit},${motion},format=yuv420p,fade=t=in:d=0.3,fade=t=out:st=${duration - 0.3}:d=0.3,drawtext=text='Recuerdo ${i + 1} de ${photos.length}':fontsize=22:fontcolor=white:box=1:boxcolor=black@0.55:boxborderw=8:x=24:y=h-th-26[v${i}]`)
      }
      const output = join(directory, 'video.mp4')
      filters.push(photos.map((_, i) => `[v${i}]`).join('') + `concat=n=${photos.length}:v=1:a=0[out]`)
      await ffmpeg('ffmpeg', [...args, '-filter_complex', filters.join(';'), '-map', '[out]', '-an',
        '-c:v', 'libx264', '-threads', '2', '-crf', '22', '-maxrate', '1400k', '-bufsize', '2M',
        '-movflags', '+faststart', output], { signal, timeout: 45_000 })
      const video = await readFile(output)
      if (!isMp4(video)) throw new Error('No se generó un MP4 reproducible.')
      return video
    } finally { await rm(directory, { recursive: true, force: true }) }
  }
}
