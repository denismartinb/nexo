import { GoogleAuth } from 'google-auth-library'
import { z } from 'zod'
import { Problem } from './mission.ts'
import { quotaKey } from './plans.ts'
import { GcsSiteObjects } from './site-release.ts'

const kms = 'https://cloudkms.googleapis.com/v1/'
const browserKeyId = (digest: string) => 'browser-' + Buffer.from(digest, 'hex').toString('base64url')
const auth = new GoogleAuth({ scopes: 'https://www.googleapis.com/auth/cloud-platform' })
const pageSchema = z.object({
  cryptoKeyVersions: z.array(z.object({ name: z.string(), state: z.string() })).default([]),
  nextPageToken: z.string().optional(),
})

async function tolerateMissing<T>(operation: Promise<T>) {
  return operation.catch((error: { response?: { status?: number } }) => {
    if (error.response?.status !== 404) throw error
  })
}

export async function eraseBrowserProfile(uid: string, bucket: string, ring: string,
  kmsAuth: Pick<GoogleAuth, 'request'> = auth, objects: Pick<GcsSiteObjects, 'eraseObject' | 'erasePrefix'> = new GcsSiteObjects(bucket)) {
  const digest = quotaKey(uid)
  const versions = ring + '/cryptoKeys/' + browserKeyId(digest) + '/cryptoKeyVersions'
  try {
    let token: string | undefined
    do {
      const url = new URL(kms + versions)
      if (token) url.searchParams.set('pageToken', token)
      const response = await tolerateMissing(kmsAuth.request({ url: url.href, timeout: 8000, retry: false }))
      if (!response) break
      const page = pageSchema.parse(response.data)
      token = page.nextPageToken
      for (const version of page.cryptoKeyVersions) {
        if (['DESTROYED', 'DESTROY_SCHEDULED'].includes(version.state)) continue
        const id = version.name.slice(versions.length + 1)
        if (version.name !== versions + '/' + id || !/^[1-9][0-9]*$/.test(id))
          throw new Error('Versión de clave inesperada.')
        await tolerateMissing(kmsAuth.request({ url: kms + version.name + ':destroy', method: 'POST', data: {}, timeout: 8000, retry: false }))
      }
    } while (token)
    const prefix = 'users/' + digest + '/browser/'
    await objects.eraseObject(prefix + 'profile-v1.enc')
    await tolerateMissing(objects.erasePrefix(prefix + 'frames/'))
  } catch {
    throw new Problem(503, 'No se pudo eliminar el perfil del navegador. Vuelve a intentarlo.')
  }
}
