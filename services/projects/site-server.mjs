import { Firestore } from '@google-cloud/firestore'
import { GoogleAuth } from 'google-auth-library'
import { isIP } from 'node:net'
import { GcsObjects } from './gcs.mjs'
import { formNotification } from './form-notification.mjs'
import { privatePreview, previewTokens, publicSites } from './http.mjs'
import { FirestoreProjects, Projects } from './projects.mjs'
import { Publications, SiteForms, verifyCaptcha, verifyEnterpriseCaptcha } from './publication.mjs'

/** Sólo datos publicados o capacidades HMAC; el relay público no recibe permisos de datos. */
export function siteServer(env, options = {}) {
  if (!env.NEXO_COLLECTION_PREFIX?.startsWith('agente_')) throw new Error('Los sitios requieren el prefijo aislado de nexo-agente.')
  if (!env.NEXO_PROJECT_BUILDS_BUCKET || !env.NEXO_SITES_BUCKET) throw new Error('Faltan los buckets privados de proyectos y sitios.')
  const captchaAuth = env.NEXO_SITES_CAPTCHA_AUTH || 'api-key'
  if (!['api-key', 'iam'].includes(captchaAuth)) throw new Error('La autenticación del captcha no es válida.')
  const auth = captchaAuth === 'iam' ? new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] }) : undefined
  const db = options.db ?? new FirestoreProjects(new Firestore({ projectId: env.GOOGLE_CLOUD_PROJECT,
    databaseId: env.NEXO_FIRESTORE_DATABASE || 'nexo' }), env.NEXO_COLLECTION_PREFIX + 'users')
  const projects = options.projects ?? new Projects({ db, objects: new GcsObjects(env.NEXO_PROJECT_BUILDS_BUCKET) })
  const publications = options.publications ?? new Publications({ projects,
    publicObjects: new GcsObjects(env.NEXO_SITES_BUCKET), sitesDomain: env.NEXO_SITES_DOMAIN, sitesOrigin: env.NEXO_SITES_ORIGIN })
  const forms = new SiteForms({ db, publications,
    captcha: options.captcha ?? (env.NEXO_SITES_CAPTCHA_SITE_KEY
      ? verifyEnterpriseCaptcha({ project: env.GOOGLE_CLOUD_PROJECT, siteKey: env.NEXO_SITES_CAPTCHA_SITE_KEY,
        apiKey: env.NEXO_SITES_CAPTCHA_API_KEY,
        ...(auth ? { getAccessToken: options.getAccessToken ?? (() => auth.getAccessToken()) } : {}),
        onFailure: details => console.warn(JSON.stringify({ event: 'sites.captcha_rejected', ...details })) })
      : verifyCaptcha(env.NEXO_SITES_CAPTCHA_SECRET)),
    clientKey: request => { const ip = request.headers.get('X-Nexo-Edge-Client-IP'); return isIP(ip ?? '') ? ip : undefined },
    notify: formNotification({ db, publications }),
  })
  const onError = () => console.error('No se pudo completar una operación de sitios.')
  const published = publicSites({ publications, forms, onError,
    captchaSiteKey: auth || env.NEXO_SITES_CAPTCHA_API_KEY ? env.NEXO_SITES_CAPTCHA_SITE_KEY : undefined })
  const preview = env.NEXO_PREVIEW_SIGNING_KEY ? privatePreview({ projects, onError,
    tokens: previewTokens({ secret: env.NEXO_PREVIEW_SIGNING_KEY }), appOrigin: env.NEXO_APP_ORIGIN }) : undefined
  return request => new URL(request.url).pathname.startsWith('/p/') && preview ? preview(request) : published(request)
}
