import { Firestore } from '@google-cloud/firestore'
import { GoogleAuth } from 'google-auth-library'
import { createServer } from 'node:http'
import { isIP } from 'node:net'
import { Readable } from 'node:stream'
import { GcsObjects } from './gcs.mjs'
import { AppData } from './app-data.mjs'
import { appDataApi } from './app-data-http.mjs'
import { parseJson, previewTokens, privatePreview, publicSites } from './http.mjs'
import { FirestoreProjects, Projects } from './projects.mjs'
import { Publications, SiteForms, verifyCaptcha } from './publication.mjs'

const env = process.env
const db = new FirestoreProjects(new Firestore({ projectId: env.GOOGLE_CLOUD_PROJECT, databaseId: env.NEXO_FIRESTORE_DATABASE || 'nexo' }),
  (env.NEXO_COLLECTION_PREFIX || '') + 'users')
const onError = () => console.error('Falló una operación de la pasarela de proyectos.')
let handler
if (env.NEXO_PROJECT_GATEWAY === 'preview') {
  if (!env.NEXO_COLLECTION_PREFIX?.startsWith('agente_')) throw new Error('La vista previa requiere el prefijo aislado de nexo-agente.')
  const projects = new Projects({ db, objects: new GcsObjects(env.NEXO_PROJECT_BUILDS_BUCKET) })
  handler = privatePreview({ projects, tokens: previewTokens({ secret: env.NEXO_PREVIEW_SIGNING_KEY }), appOrigin: env.NEXO_APP_ORIGIN, onError })
} else if (env.NEXO_PROJECT_GATEWAY === 'public' && (env.NEXO_SITES_DOMAIN || env.NEXO_SITES_ORIGIN)) {
  const publications = new Publications({ projects: { db }, publicObjects: new GcsObjects(env.NEXO_SITES_BUCKET),
    sitesDomain: env.NEXO_SITES_DOMAIN, sitesOrigin: env.NEXO_SITES_ORIGIN })
  const auth = new GoogleAuth()
  const forms = new SiteForms({ db, publications,
    captcha: verifyCaptcha(env.NEXO_SITES_CAPTCHA_SECRET),
    clientKey: request => {
      const ip = request.headers.get('X-Nexo-Edge-Client-IP')
      return isIP(ip ?? '') ? ip : undefined
    },
    notify: async ({ id, uid, slug, name }) => {
      const url = env.NEXO_PROJECT_NOTIFICATIONS_URL
      if (!url) throw new Error('No se han configurado las notificaciones de formularios.')
      const client = await auth.getIdTokenClient(env.NEXO_PROJECT_NOTIFICATIONS_AUDIENCE || url)
      await client.request({ url, method: 'POST', data: { kind: 'site.form.submitted', id, uid, slug, name },
        headers: { 'Idempotency-Key': id }, retry: false, timeout: 10_000 })
    },
  })
  // P22 · Nexo Data en el origen propio de cada app. Sin clave de sesión ni URL interna de la API, no hay `/api/`.
  // La pasarela solo avisa a la API (correo pendiente, clasificar): qué se envía y a quién lo relee la API del almacén.
  let appData
  if (env.NEXO_APPS_SESSION_SECRET && env.NEXO_APPS_INTERNAL_URL) {
    const internal = new URL(env.NEXO_APPS_INTERNAL_URL).origin
    const call = async (path, data) => {
      const client = await auth.getIdTokenClient(env.NEXO_APPS_INTERNAL_AUDIENCE || internal)
      return (await client.request({ url: internal + path, method: 'POST', data, retry: false, timeout: 10_000 })).data
    }
    const data = new AppData({ db, secret: env.NEXO_APPS_SESSION_SECRET,
      deliver: (slug, id) => call('/internal/apps/deliver', { slug, id }),
      classifier: (slug, text) => call('/internal/apps/classify', { slug, text }),
      log: event => console.log(JSON.stringify(event)) })
    appData = appDataApi({ data, parseJson })
  }
  handler = publicSites({ publications, forms, appData, onError })
} else {
  throw new Error('Modo de pasarela no configurado.')
}

createServer(async (incoming, outgoing) => {
  try {
    const hasBody = !['GET', 'HEAD'].includes(incoming.method)
    if (!/^[a-z0-9.-]+$/i.test(incoming.headers.host ?? '') || !incoming.url?.startsWith('/') || incoming.url.startsWith('//')) {
      outgoing.writeHead(400).end()
      return
    }
    const request = new Request('https://' + incoming.headers.host + incoming.url, {
      method: incoming.method, headers: incoming.headers,
      ...(hasBody ? { body: Readable.toWeb(incoming), duplex: 'half' } : {}),
    })
    const response = await handler(request)
    outgoing.writeHead(response.status, Object.fromEntries(response.headers))
    if (response.body) Readable.fromWeb(response.body).pipe(outgoing)
    else outgoing.end()
  } catch {
    onError()
    if (!outgoing.headersSent) outgoing.writeHead(503)
    outgoing.end()
  }
}).listen(Number(env.PORT || 8080), '0.0.0.0')
