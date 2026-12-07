import type { GoogleAuth } from 'google-auth-library'

export class GcsObjects {
  constructor(bucket: string, auth?: GoogleAuth)
  bucket: string
  read(name: string, generation?: string): Promise<Buffer | undefined>
  put(name: string, bytes: Buffer): Promise<void>
  list(prefix: string): AsyncGenerator<{ name: string; size: string; generation: string }>
  remove(prefix: string): Promise<void>
}
