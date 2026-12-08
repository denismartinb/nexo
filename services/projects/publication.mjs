import { parseManifest } from './app-manifest.mjs'
import { newId, projectKey, requireValue, sha256, validSlug } from './projects.mjs'

const hostName = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
const approvalId = /^[0-9a-f-]{36}$/
const siteKey = slug => 'nexo_sites_v1/' + slug
const receiptKey = (project, id) => project + '/publicationRequests/' + id
const wasRemoved = (receipt, site) => receipt.removed === true ||
  (site?.release === receipt.id && (!site.prefix || site.withdrawn))

export class Publications {
  /** `appData`: P22, `{ data: AppData, enabled(uid) }`; con la bandera, una versión con `nexo-data.json` tiene backend. */
  constructor({ projects, publicObjects, sitesDomain, sitesOrigin, ask, purge, appData, now = Date.now }) {
    requireValue(!sitesDomain || hostName.test(sitesDomain), 500, 'Dominio público no válido.')
    if (sitesOrigin) {
      const origin = new URL(sitesOrigin)
      requireValue(origin.protocol === 'https:' && origin.origin === sitesOrigin, 500, 'Origen público no válido.')
    }
    Object.assign(this, { db: projects.db, projects, publicObjects, sitesDomain, sitesOrigin, ask, purge, appData, now })
    // El modo por ruta sirve directamente desde Cloud Run: no tiene una CDN que purgar.
    if (!sitesDomain && sitesOrigin && !purge) this.purge = async () => {}
  }

  enabled() {
    requireValue(this.sitesDomain || this.sitesOrigin, 503, 'No hay destino público configurado. Solo está disponible la vista privada.')
  }

  async propose({ uid, id, version, slug, action = 'publish', missionId }) {
    this.enabled()
    requireValue(action === 'publish' || action === 'rollback', 400, 'Acción no válida.')
    const key = projectKey(uid, id)
    const [project, build] = await Promise.all([this.db.get(key), this.projects.version(uid, id, version)])
    requireValue(project && build.deliveryIntegrityChecked && build.screenshot, 409, 'Falta comprobar la integridad de la entrega y su captura PNG.')
    if (action === 'rollback') requireValue(project.public && project.public.version !== version, 409, 'Elige otra versión para volver atrás.')
    const name = slug ?? project.public?.slug
    requireValue(validSlug(name), 400, 'Elige un nombre de sitio válido.')
    const site = await this.db.get(siteKey(name))
    requireValue(!site || (site.project === key && !site.withdrawn), 409, 'El sitio no está disponible.')
    const idRequest = newId()
    const url = this.sitesDomain ? 'https://' + name + '.' + this.sitesDomain : this.sitesOrigin + '/sites/' + name + '/'
    const approval = { id: idRequest, uid, project: key, version, digest: build.digest, slug: name, url, action,
      previous: project.public?.release ?? null, state: 'requested', expiresAt: this.now() + 24 * 60 * 60 * 1000 }
    await this.db.transaction(async tx => tx.set(receiptKey(key, idRequest), approval))
    const screenshotHref = `/v1/projects/${id}/versions/${version}/screenshot`
    if (missionId) await this.ask({ uid, missionId, approvalId: idRequest, action, url, screenshotHref, version, digest: build.digest })
    return { approvalId: idRequest, url, screenshotHref, version, digest: build.digest, action }
  }

  async approve(uid, id, { approvalId: requestId, version, digest }) {
    this.enabled()
    requireValue(typeof requestId === 'string' && approvalId.test(requestId), 400, 'Aprobación no válida.')
    const key = receiptKey(projectKey(uid, id), requestId)
    return this.db.transaction(async tx => {
      const receipt = await tx.get(key)
      requireValue(receipt?.uid === uid && receipt.version === version && receipt.digest === digest &&
        receipt.expiresAt > this.now(), 409, 'No hay autorización para esta huella.')
      if (receipt.state === 'published') requireValue(!wasRemoved(receipt, await tx.get(siteKey(receipt.slug))),
        409, 'Esta publicación se retiró.')
      if (receipt.state === 'requested') tx.set(key, { ...receipt, state: 'approved', approvedBy: uid, approvedAt: this.now() })
    })
  }

  async publish(uid, id, { approvalId: requestId, version, digest, action = 'publish', ownerEmail }) {
    this.enabled()
    requireValue(typeof requestId === 'string' && approvalId.test(requestId), 400, 'Aprobación no válida.')
    const key = projectKey(uid, id)
    const receiptPath = receiptKey(key, requestId)
    const receipt = await this.db.transaction(async tx => {
      const current = await tx.get(receiptPath)
      requireValue(current?.approvedBy === uid && current.version === version && current.digest === digest && current.action === action &&
        (current.state === 'published' || current.state === 'approved') && current.expiresAt > this.now(),
      409, 'Esta versión y huella no tienen una aprobación explícita.')
      if (current.state === 'published') requireValue(!wasRemoved(current, await tx.get(siteKey(current.slug))),
        409, 'Esta publicación se retiró.')
      return current
    })
    if (receipt.state === 'published') {
      await this.cleanup(receipt)
      await this.provisionData(uid, id, version, receipt.public, ownerEmail)
      return receipt.public
    }
    const build = await this.projects.version(uid, id, version)
    requireValue(build.digest === digest, 409, 'La huella aprobada no coincide con la versión.')
    requireValue(build.deliveryIntegrityChecked && build.screenshot, 409, 'Falta comprobar la integridad de la entrega y su captura PNG.')
    const manifest = await this.dataManifest(uid, id, version, build)
    const { slug, url } = receipt
    const prefix = slug + '/' + requestId + '/'
    for (const [name, sha] of Object.entries(build.files)) {
      await this.publicObjects.put(prefix + name, await this.projects.distFile(uid, id, version, name, sha))
    }
    const result = await this.db.transaction(async tx => {
      const [current, project, site] = await Promise.all([tx.get(receiptPath), tx.get(key), tx.get(siteKey(slug))])
      if (current.state === 'published') {
        requireValue(current.expiresAt > this.now() && !wasRemoved(current, site), 409, 'Esta publicación se retiró o la aprobación venció.')
        return current
      }
      requireValue(current.state === 'approved' && current.expiresAt > this.now() &&
        (project.public?.release ?? null) === receipt.previous, 409, 'El sitio cambió; solicita una nueva aprobación.')
      requireValue(!site || (site.project === key && !site.withdrawn), 409, 'El sitio no está disponible.')
      const previous = project.public
      const oldSite = previous && previous.slug !== slug ? await tx.get(siteKey(previous.slug)) : null
      const publication = { slug, url, version, digest, release: requestId }
      tx.set(siteKey(slug), { ...publication, uid, project: key, withdrawn: false, prefix })
      if (oldSite) tx.set(siteKey(previous.slug), { ...oldSite, prefix: null })
      tx.set(key, { ...project, public: publication })
      const published = { ...current, state: 'published', public: publication, publishedAt: this.now(),
        cleanupPrefix: previous ? previous.slug + '/' + previous.release + '/' : null, previousSlug: previous?.slug ?? null }
      tx.set(receiptPath, published)
      return published
    })
    await this.cleanup(result)
    if (manifest) await this.provisionData(uid, id, version, result.public, ownerEmail, manifest)
    return result.public
  }

  /** P22: el manifiesto de datos de esta versión, validado antes de publicar nada. Sin bandera o sin dominio, nada. */
  async dataManifest(uid, id, version, build) {
    if (!this.appData || !this.sitesDomain || !Object.hasOwn(build.sourceFiles ?? {}, 'nexo-data.json')) return undefined
    if (!await this.appData.enabled(uid)) return undefined
    const bytes = await this.projects.verifiedFile(uid, id, version, 'source/nexo-data.json', build.sourceFiles['nexo-data.json'])
    try { return parseManifest(bytes.toString('utf8')) } catch (error) { requireValue(false, 409, error.message) }
  }

  async provisionData(uid, id, version, publication, ownerEmail, manifest) {
    manifest ??= await this.dataManifest(uid, id, version, await this.projects.version(uid, id, version))
    if (!manifest || !publication) return
    await this.appData.data.provision({ slug: publication.slug, uid, project: projectKey(uid, id), url: publication.url, ownerEmail, manifest })
  }

  async cleanup({ slug, previousSlug, cleanupPrefix }) {
    if (cleanupPrefix) await this.publicObjects.remove(cleanupPrefix)
    await this.purge(slug)
    if (previousSlug && previousSlug !== slug) await this.purge(previousSlug)
  }

  async unpublish(uid, id, withdraw = false, overrideSlug) {
    this.enabled()
    const key = projectKey(uid, id)
    const site = await this.db.transaction(async tx => {
      const project = await tx.get(key)
      const removalKey = key + '/publicationRequests/removal'
      const removal = await tx.get(removalKey)
      const slug = overrideSlug ?? project?.public?.slug
      if (!slug && removal) return removal
      requireValue(project && slug, 404, 'No hay sitio publicado.')
      const current = await tx.get(siteKey(slug))
      requireValue(current?.project === key, 404, 'No hay sitio publicado.')
      const activeReceipt = current.release ? await tx.get(receiptKey(key, current.release)) : null
      if (activeReceipt) tx.set(receiptKey(key, current.release), { ...activeReceipt, removed: true })
      if (project.public?.slug === slug) tx.set(key, { ...project, public: null })
      const removed = { slug, cleanupPrefix: current.prefix ?? current.removedPrefix ?? null }
      tx.set(siteKey(slug), { ...current, prefix: null, withdrawn: current.withdrawn || withdraw, removedPrefix: removed.cleanupPrefix })
      tx.set(removalKey, removed)
      return removed
    })
    await this.cleanup(site)
  }

  async withdraw(slug) {
    const site = await this.site(slug)
    await this.unpublish(site.uid, site.project.split('/').at(-1), true, slug)
  }

  async site(slug) {
    this.enabled()
    requireValue(validSlug(slug), 404, 'Sitio no encontrado.')
    const site = await this.db.get(siteKey(slug))
    requireValue(site, 404, 'Sitio no encontrado.')
    return site
  }
}

export function cdnPurge({ auth, project, urlMap, sitesDomain }) {
  return async slug => {
    const response = await auth.request({ method: 'POST', timeout: 10_000, retry: false,
      url: `https://compute.googleapis.com/compute/v1/projects/${encodeURIComponent(project)}/global/urlMaps/${encodeURIComponent(urlMap)}/invalidateCache`,
      data: { host: slug + '.' + sitesDomain, path: '/*' } })
    return response.data.name
  }
}

export class SiteForms {
  constructor({ db, publications, captcha, notify, clientKey, now = Date.now }) {
    Object.assign(this, { db, publications, captcha, notify, clientKey, now })
  }

  async submit(slug, name, body, request) {
    const site = await this.publications.site(slug)
    requireValue(site.prefix && !site.withdrawn, 404, 'Sitio no encontrado.')
    requireValue(validSlug(name) && typeof body.token === 'string' && body.token.length > 0 && body.token.length <= 4096 &&
      body.fields && Object.getPrototypeOf(body.fields) === Object.prototype, 400, 'Formulario no válido.')
    const fields = Object.entries(body.fields)
    requireValue(fields.length > 0 && fields.length <= 32 && fields.every(([key, value]) => validSlug(key) &&
      typeof value === 'string' && value.length <= 4000), 400, 'Campos de formulario no válidos.')
    const client = await this.clientKey(request)
    requireValue(client, 503, 'No se pudo verificar el origen del formulario.')
    const at = this.now()
    const id = sha256(body.token)
    const key = siteKey(slug) + '/formSubmissions/' + id
    const limitKey = siteKey(slug) + '/rate/' + sha256(client + ':' + Math.floor(at / 60_000))
    await this.db.transaction(async tx => {
      const rate = await tx.get(limitKey)
      requireValue((rate?.count ?? 0) < 5, 429, 'Has enviado demasiados formularios. Inténtalo en un minuto.')
      tx.set(limitKey, { count: (rate?.count ?? 0) + 1, expiresAt: new Date(at + 120_000) })
    })
    let saved = await this.db.get(key)
    if (!saved) {
      requireValue(await this.captcha({ token: body.token, hostname: new URL(site.url).hostname, action: 'contact' }),
        403, 'No se ha podido verificar el captcha.')
      saved = await this.db.transaction(async tx => {
        const previous = await tx.get(key)
        if (previous) return previous
        const item = { id, uid: site.uid, name, fields: Object.fromEntries(fields), at, notified: false }
        tx.set(key, item)
        return item
      })
    }
    if (!saved.notified) {
      await this.notify({ ...saved, slug })
      await this.db.transaction(async tx => tx.set(key, { ...saved, notified: true }))
    }
  }

  async report(slug, { token, reason }, request) {
    const site = await this.publications.site(slug)
    requireValue(site.prefix && !site.withdrawn, 404, 'Sitio no encontrado.')
    requireValue(typeof token === 'string' && token.length > 0 && token.length <= 4096 &&
      typeof reason === 'string' && reason.trim() && reason.length <= 2000, 400, 'Denuncia no válida.')
    requireValue(await this.clientKey(request) && await this.captcha({ token, hostname: new URL(site.url).hostname, action: 'report' }),
      403, 'No se ha podido verificar el captcha.')
    const key = siteKey(slug) + '/reports/' + sha256(token)
    await this.db.transaction(async tx => tx.set(key, { slug, release: site.release, reason, at: this.now(), state: 'open' }))
  }
}

export function verifyCaptcha(secret, fetcher = fetch) {
  return async ({ token, hostname, action }) => {
    if (!secret) return false
    const result = await fetcher('https://www.google.com/recaptcha/api/siteverify', { method: 'POST',
      body: new URLSearchParams({ secret, response: token }), signal: AbortSignal.timeout(5000) })
    if (!result.ok) return false
    const data = await result.json()
    return data.success === true && data.hostname === hostname && data.action === action && data.score >= 0.5
  }
}

const captchaApiReasons = new Set(['API_KEY_INVALID', 'API_KEY_SERVICE_BLOCKED', 'API_KEY_HTTP_REFERRER_BLOCKED',
  'API_KEY_IP_ADDRESS_BLOCKED', 'API_KEY_EXPIRED', 'SERVICE_DISABLED', 'BILLING_DISABLED', 'RATE_LIMIT_EXCEEDED',
  'CONSUMER_INVALID', 'PERMISSION_DENIED', 'UNAUTHENTICATED'])
const captchaInvalidReasons = new Set(['UNKNOWN_INVALID_REASON', 'MALFORMED', 'EXPIRED', 'DUPE', 'MISSING', 'BROWSER_ERROR'])

export function verifyEnterpriseCaptcha({ project, siteKey, apiKey, getAccessToken, onFailure }, fetcher = fetch) {
  const reject = details => {
    // La telemetría nunca modifica el resultado de la verificación ni recibe el token.
    try { onFailure?.(details) } catch { /* Mantener el rechazo aunque falle el logger. */ }
    return false
  }
  return async ({ token, hostname, action }) => {
    if (!project || !siteKey || (!apiKey && !getAccessToken)) return reject({ stage: 'configuration' })
    const headers = { 'Content-Type': 'application/json' }
    if (getAccessToken) {
      let accessToken
      try { accessToken = await getAccessToken() } catch { return reject({ stage: 'authentication' }) }
      if (typeof accessToken !== 'string' || !accessToken) return reject({ stage: 'authentication' })
      headers.Authorization = 'Bearer ' + accessToken
    } else headers['X-Goog-Api-Key'] = apiKey
    const result = await fetcher('https://recaptchaenterprise.googleapis.com/v1/projects/' + encodeURIComponent(project) + '/assessments', {
      method: 'POST', headers,
      body: JSON.stringify({ event: { token, siteKey, expectedAction: action } }), signal: AbortSignal.timeout(5000),
    })
    if (!result.ok) {
      const error = await result.json().catch(() => ({}))
      const details = error?.error?.details
      const reason = Array.isArray(details) ? details.find(item => captchaApiReasons.has(item?.reason))?.reason : undefined
      return reject({ stage: 'upstream', status: result.status, reason: reason ?? 'UNKNOWN' })
    }
    const data = await result.json()
    const checks = { valid: data.tokenProperties?.valid === true, hostname: data.tokenProperties?.hostname === hostname,
      action: data.tokenProperties?.action === action, score: data.riskAnalysis?.score >= 0.5 }
    if (Object.values(checks).every(Boolean)) return true
    const invalidReason = data.tokenProperties?.invalidReason
    return reject({ stage: 'assessment', checks,
      invalidReason: captchaInvalidReasons.has(invalidReason) ? invalidReason : 'UNKNOWN' })
  }
}
