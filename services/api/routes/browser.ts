import type { Express } from 'express'
import type { IncomingMessage, Server } from 'node:http'
import { setTimeout as delay } from 'node:timers/promises'
import { WebSocketServer } from 'ws'
import { z } from 'zod'
import { browserAction,browserInput,fullBrowserControl,type FullBrowserView } from '../browser.ts'
import { credentialId, credentialOrigin, credentialResponse, sealBrowserCredential } from '../credential-vault.ts'
import { event,Problem,terminal } from '../mission.ts'
import { allowedOrigin } from '../origin.ts'
import type { ApiContext } from '../services.ts'
import { asUser,requireUserId } from '../user-context.ts'

async function browserMission(context: ApiContext, key: string, access: 'view' | 'active' | 'control' = 'view') {
  const uid = requireUserId()
  const runner = await context.runner?.read(uid, key)
  if (runner) {
    if (!runner.browserUrl) throw new Problem(404, 'Misión sin navegador.')
    if (access !== 'view' && (['failed', 'cancelled'].includes(runner.state) ||
        access === 'active' && runner.state === 'completed')) throw new Problem(409, 'Misión de navegador no activa.')
    return runner
  }
  const mission = await context.store.read(key)
  if (mission?.userId !== uid || !mission.browserUrl) throw new Problem(404, 'Misión sin navegador.')
  if (access !== 'view' && terminal(mission)) throw new Problem(409, 'Misión de navegador no activa.')
  return undefined
}

const input = z.object({ revision: z.number().int().positive(), input: browserInput }).strict()
const optionalCredentialOrigin = credentialOrigin.optional()
async function pendingCredential(context: ApiContext, key: string, request: string) {
  const mission = await browserMission(context, key, 'active')
  if (!mission) {
    const frame = await context.browser.operation(key, 'status')
    if (frame.id !== key || frame.credential?.id !== request)
      throw new Problem(409, 'La solicitud ya no está pendiente.')
    return { origin: credentialOrigin.parse(frame.credential.origin),
      recipientOrigin: optionalCredentialOrigin.parse(frame.credential.recipientOrigin),
      field: frame.credential.fieldRef ? 'otp' as const : undefined, frame }
  }
  if (mission.state !== 'waiting_user' || mission.pendingAttentionId !== request || !context.runner)
    throw new Problem(409, 'La solicitud ya no está pendiente.')
  const item = await context.runner.store.get<{ kind: string; state: string; credentialOrigin?: string;
    credentialRecipientOrigin?: string; credentialField?: 'otp' }>(
    context.runner.store.mission(mission.userId, key) + '/attention/' + request)
  if (item?.kind !== 'credential' || item.state !== 'open') throw new Problem(409, 'La solicitud ya no está pendiente.')
  return { origin: credentialOrigin.parse(item.credentialOrigin),
    recipientOrigin: optionalCredentialOrigin.parse(item.credentialRecipientOrigin), field: item.credentialField, runner: context.runner,
    recoveryUrl: mission.browserCredentialRecovery?.id === request ? mission.browserCredentialRecovery.url : undefined }
}

const staleCredential = (error: unknown) => error instanceof Problem && [404, 409].includes(error.status)
const expiredCredential = () => new Problem(410, 'La página caducó. Vuelve a abrirla para iniciar sesión.')
const uncertainCredential = () => new Problem(502, 'No se pudo confirmar el envío. Comprueba la página antes de volver a iniciar sesión.')

async function recoverCredential(browser: ApiContext['browser'], key: string, uid: string, origin: string,
  recipientOrigin: string | undefined, recoveryUrl: string | undefined, frame?: FullBrowserView) {
  if (!recoveryUrl) throw expiredCredential()
  try {
    const url = new URL(recoveryUrl)
    if (url.origin !== origin || url.username || url.password || url.search || url.hash) throw expiredCredential()
    if (!frame || frame.phase === 'finished') {
      const open = () => browser.operation(key, 'open', { uid, url: url.href, recover: true })
      frame = await open().catch(error => {
        if (!(error instanceof Problem) || error.status !== 425) throw error
        return open()
      })
    }
    if (frame.id !== key || frame.credential || !['agent', 'manual'].includes(frame.phase)) throw expiredCredential()
    const recovered = await browser.operation(key, 'control', {
      kind: 'recover_credential', revision: frame.revision, url: url.href, origin, ...(recipientOrigin ? { recipientOrigin } : {}),
    })
    if (recovered.id !== key || !recovered.credential || recovered.credential.fieldRef ||
        recovered.credential.origin !== origin || recovered.credential.recipientOrigin !== recipientOrigin)
      throw expiredCredential()
    return recovered
  } catch { throw expiredCredential() }
}

function registerBrowserCredentials(app: Express, context: ApiContext) {
  const { browser, credentials, id } = context
  if (!credentials) return
  const path = '/v1/missions/:id/browser/credentials/:request'
  app.use(path, (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next() })
  app.get(path, async (req, res) => {
    const key = id.parse(req.params.id), request = credentialId.parse(req.params.request)
    const { origin, recipientOrigin, field } = await pendingCredential(context, key, request)
    res.json({ entries: field === 'otp' ? [] : await credentials.list(requireUserId(), recipientOrigin ?? origin) })
  })
  app.post(path, async (req, res) => {
    const key = id.parse(req.params.id), request = credentialId.parse(req.params.request), uid = requireUserId()
    const input = credentialResponse.parse(req.body)
    const { origin, recipientOrigin, field, runner, frame: legacyFrame, recoveryUrl } =
      await pendingCredential(context, key, request)
    if (input.kind !== 'skip' && (input.kind === 'otp') !== (field === 'otp'))
      throw new Problem(400, 'Usa el formulario de esta solicitud.')
    const status = () => browser.operation(key, 'status').catch(error => {
      if (staleCredential(error)) return undefined
      throw error
    })
    let frame = legacyFrame ?? await status()
    const matches = (value?: FullBrowserView) => value?.id === key && value?.credential?.id === request &&
      value.credential.origin === origin && value.credential.recipientOrigin === recipientOrigin
    if (input.kind === 'skip') {
      if (frame?.credential?.id === request) await browser.operation(key, 'control', {
        kind: 'skip_credential', id: request, revision: frame.revision, ...(!runner ? { manual: true } : {}),
      }).catch(error => { if (!(error instanceof Problem) || error.status !== 404) throw error })
      await runner?.resolve(uid, request, { choice: 'skip' }, true)
      res.status(204).end(); return
    }
    if (input.kind === 'otp') {
      if (!frame?.credential || !matches(frame)) throw expiredCredential()
      const { fieldRef, expiresAt } = frame.credential
      if (!fieldRef || !expiresAt || expiresAt <= Date.now()) throw expiredCredential()
      const { revision } = frame
      const box = sealBrowserCredential({ otp: input.otp }, frame.credential, [request, origin, uid, key, revision, fieldRef, expiresAt, 'otp'])
      await runner?.claimBrowserCredential(uid, key, request)
      await runner?.markBrowserCredentialUse(uid, key, request)
      const result = await browser.operation(key, 'control', { kind: 'fillCredential', field: 'otp', id: request, origin, revision, fieldRef, box })
        .catch(error => { throw staleCredential(error) ? expiredCredential() : uncertainCredential() })
      await runner?.resolve(uid, request, { choice: 'submitted' }, true)
      res.json({ summary: result.summary }); return
    }
    if (frame?.credential?.fieldRef) throw expiredCredential()
    const destination = input.destination
    if (destination?.recipientOrigin !== recipientOrigin || destination && destination.origin !== origin)
      throw new Problem(409, 'Confirma el destino indicado en la tarjeta de credenciales.')
    const vaultOrigin = recipientOrigin ?? origin
    const secret = input.kind === 'saved' ? await credentials.use(uid, input.id, vaultOrigin)
      : { password: input.password, ...(input.username ? { username: input.username } : {}) }
    await runner?.claimBrowserCredential(uid, key, request)
    const recover = (current?: FullBrowserView) => recoverCredential(browser, key, uid, origin, recipientOrigin, recoveryUrl, current)
    let recovered = false
    async function submit(current: FullBrowserView) {
      const pending = current.credential!
      const box = sealBrowserCredential(secret, pending)
      await runner?.markBrowserCredentialUse(uid, key, request)
      return browser.operation(key, 'control', { kind: 'submit_credential', id: pending.id, origin, revision: current.revision, box,
        ...(recipientOrigin ? { recipientOrigin } : {}) })
        .catch(error => { throw staleCredential(error) ? error : uncertainCredential() })
    }
    const original = !!frame && matches(frame)
    if (!original) { frame = await recover(frame); recovered = true }
    const result = await submit(frame!).catch(async error => {
      if (!staleCredential(error)) throw error
      if (!original) throw expiredCredential()
      const current = await status()
      const fresh = current && matches(current) ? current : await recover(current)
      recovered = fresh !== current
      return submit(fresh).catch(retryError => { if (staleCredential(retryError)) throw expiredCredential(); throw retryError })
    })
    let saved = true
    if (input.kind === 'new' && input.label) {
      try { await credentials.add(uid, { ...secret, origin: vaultOrigin, label: input.label }) }
      catch { saved = false }
    }
    const next = result.credential
    await runner?.resolve(uid, request, { choice: saved ? 'submitted' : 'submitted-unsaved' }, true,
      next?.fieldRef && next.expiresAt && (next.origin === origin || next.origin === recipientOrigin) &&
        next.id !== request && result.id === key
        ? { id: next.id, origin: next.origin } : undefined)
    res.json({ summary: result.summary, ...(recovered ? { recovered: true } : {}),
      ...(result.credentialResult ? { credentialResultId: result.credentialResult.id } : {}) })
  })
}

async function manualNavigation(context: ApiContext, key: string, action: { revision: number },
  operation: () => Promise<FullBrowserView>, message: string) {
  try { return await operation() }
  catch (error) {
    if (!(error instanceof Problem) || ![502, 503, 504].includes(error.status)) throw error
    for (const pause of [0, 350, 650]) {
      if (pause) await delay(pause)
      const current = await context.browser.operation(key, 'status').catch(() => undefined)
      if (current && current.revision > action.revision) return current
    }
    throw new Problem(error.status, message)
  }
}

async function manualInput(context: ApiContext, key: string, data: unknown) {
  const runner = await browserMission(context, key, 'control')
  const action = input.parse(data)
  const operate = () => context.browser.operation(key, 'control', { kind: 'input', revision: action.revision, ...action.input })
  const frame = await (action.input.event === 'click' ? manualNavigation(context, key, action, operate,
    'No se pudo confirmar el clic. Comprueba la página antes de repetirlo.') : operate())
  if (runner?.jobToken && runner.state !== 'completed' && frame.approval) await context.recordBrowserApproval(
    { userId: runner.userId, missionId: key, seq: runner.launchSeq }, runner.jobToken, frame)
    .catch(error => {
      if (!(error instanceof Problem) || ![403, 409].includes(error.status))
        console.warn(JSON.stringify({ event: 'browser.manual_approval_registration_failed' }))
    })
  return frame
}

async function browserControl(context: ApiContext, key: string, body: unknown) {
  const action = fullBrowserControl.parse(body)
  const runner = await browserMission(context, key, 'control')
  if (action.kind === 'decision') {
    const frame = await context.browser.operation(key, 'status')
    if (frame.approval?.id !== action.id || frame.revision !== action.revision ||
        action.choice === 'approve_all' && !frame.approval.canApproveAll) throw new Problem(409, 'La aprobación ya no está pendiente.')
    if (runner?.state === 'completed') {
      const result = await context.browser.operation(key, 'control', action)
      await context.audit.write('browser.decision', key + '.' + action.id, action.choice)
      return result
    }
    if (runner) {
      if (!runner.jobToken || !context.runner) throw new Problem(409, 'Misión de navegador no activa.')
      const pending = await context.recordBrowserApproval(
        { userId: runner.userId, missionId: key, seq: runner.launchSeq }, runner.jobToken, frame)
      await context.runner.resolve(requireUserId(), pending.id, { choice: action.choice })
      return context.browser.operation(key, 'status')
    }
    await context.store.change(key, mission => {
      if (!mission || terminal(mission)) throw new Problem(409, 'Misión no activa.')
      const detail = 'browser:' + action.id + ':' + action.choice
      if (mission.events.some(item => item.type === 'attention.resolved' && item.detail?.startsWith('browser:' + action.id + ':'))) {
        throw new Problem(409, 'La aprobación ya se decidió.')
      }
      event(mission, 'attention.resolved', detail)
      return { value: undefined, mission }
    })
  }
  const operate = () => context.browser.operation(key, 'control', action)
  const result = await (action.kind === 'navigate' ? manualNavigation(context, key, action, operate,
    'No se pudo confirmar que se abrió la dirección. Comprueba la página antes de repetirlo.') : operate())
  if (action.kind === 'resume' && result.phase === 'agent' && runner?.browserControlPending)
    await context.runner!.resumeBrowser(runner.userId, key)
  return result
}

function header(req: IncomingMessage, name: string) {
  const value = req.headers[name]
  return typeof value === 'string' ? value : undefined
}
export function registerBrowserSocket(server: Server, context: ApiContext) {
  if (!context.browser.full || context.config.env.NEXO_ENTRYPOINT === 'callbacks') return
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false })
  server.on('upgrade', async (req, socket, head) => {
    const match = /^\/v1\/missions\/([a-f0-9]{64})\/browser\/socket$/.exec(req.url ?? '')
    const origin = header(req, 'origin')
    if (!match || !origin || !allowedOrigin(origin, header(req, 'host'), header(req, 'sec-fetch-site'))) return socket.destroy()
    try {
      const user = context.localAccess ? { uid: 'local-owner', email: 'local@localhost' }
        : await context.owner.require(header(req, 'x-goog-iap-jwt-assertion'))
      const key = match[1]
      await asUser(user, () => browserMission(context, key, 'control'))
      if (socket.destroyed) return
      sockets.handleUpgrade(req, socket, head, ws => {
        let busy = false
        const expiry = setTimeout(() => ws.close(1000), 600_000).unref()
        ws.on('error', () => ws.close())
        ws.once('close', () => clearTimeout(expiry))
        ws.on('message', async (raw, isBinary) => {
          if (ws.readyState !== ws.OPEN) return
          if (busy || isBinary) { ws.send(JSON.stringify({ error: 'Entrada no disponible.' })); return }
          busy = true
          try {
            const frame = await asUser(user, () => manualInput(context, key, JSON.parse(raw.toString())))
            if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ frame }))
          } catch {
            if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ error: 'Entrada no disponible.' }))
          } finally { busy = false }
        })
      })
    } catch { socket.destroy() }
  })
}

export function registerBrowser(app: Express, context: ApiContext) {
  const { store, audit, browser, requireOwner, id, emit } = context
  app.get('/v1/browser', async (req, res) => {
    await requireOwner(req, res)
    res.json({ available: browser.available, ...(browser.full ? { full: true } : {}) })
  })

  if (browser.full) {
    registerBrowserCredentials(app, context)
    app.get('/v1/missions/:id/browser', async (req, res) => {
      const key = id.parse(req.params.id)
      const mission = await browserMission(context, key)
      const frame = await browser.operation(key, 'status')
      if (mission && frame.reference) await context.runner!.browserFrame(mission.userId, key, frame.frameSequence,
        { type: 'browser.frame', href: frame.reference, url: frame.url, title: frame.title, mode: frame.phase === 'manual' ? 'user' : 'agent' })
      res.json(frame)
    })
    for (const [route, kind] of [['takeover', 'take'], ['release', 'resume']] as const) {
      app.post('/v1/missions/:id/browser/' + route, async (req, res) => {
        res.json(await browserControl(context, id.parse(req.params.id), { revision: req.body?.revision, kind }))
      })
    }
    app.post('/v1/missions/:id/browser/input', async (req, res) => {
      res.json(await manualInput(context, id.parse(req.params.id), req.body))
    })
    app.post('/v1/missions/:id/browser/control', async (req, res) => {
      res.json(await browserControl(context, id.parse(req.params.id), req.body))
    })
    app.get('/v1/browser/:id/frames', async (req, res) => {
      const key = id.parse(req.params.id)
      const mission = await browserMission(context, key)
      res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' }).flushHeaders()
      const end = Date.now() + 20_000
      let revision = 0, frameSequence = 0
      let reference: string | undefined
      let recording = false
      while (!res.destroyed && Date.now() < end) {
        try {
          const frame = await browser.operation(key, 'status')
          if (frame.revision !== revision || frame.frameSequence !== frameSequence) {
            if (mission?.jobToken && mission.state !== 'completed' && frame.approval && frame.revision !== revision) {
              await context.recordBrowserApproval({ userId: mission.userId, missionId: key, seq: mission.launchSeq }, mission.jobToken, frame)
                .catch(error => { if (!(error instanceof Problem) || ![403, 409].includes(error.status)) throw error })
            }
            if (!emit(res, 'frame', frame)) break
            revision = frame.revision
            frameSequence = frame.frameSequence
          }
          if (frame.reference && frame.reference !== reference && !recording) {
            if (!emit(res, 'browser.frame', { sequence: frame.frameSequence, reference: frame.reference })) break
            reference = frame.reference
            if (mission) {
              recording = true
              void context.runner!.browserFrame(mission.userId, key, frame.frameSequence,
                { type: 'browser.frame', href: frame.reference, url: frame.url, title: frame.title, mode: frame.phase === 'manual' ? 'user' : 'agent' })
                .catch(() => { console.warn(JSON.stringify({ event: 'browser.frame_recording_failed' })) })
                .finally(() => { recording = false })
            }
          }
          if (frame.phase === 'finished') break
        } catch (error) {
          if (!(error instanceof Problem) || ![404, 409, 425].includes(error.status)) break
        }
        await delay(500)
      }
      res.end()
    })
    return
  }

  app.get('/v1/browser/:id/frames', async (req, res) => {
    await requireOwner(req, res)
    const key = id.parse(req.params.id)
    if (!(await store.read(key))?.browserUrl) throw new Problem(404, 'Misión sin navegador.')
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', 'X-Accel-Buffering': 'no' }).flushHeaders()
    const end = Date.now() + 20_000
    let seen = 0
    while (!res.destroyed && Date.now() < end) {
      try {
        const frame = await browser.snapshot(key)
        if (frame.revision !== seen) {
          if (!emit(res, 'frame', frame)) break
          seen = frame.revision
        }
        if (frame.phase === 'finished') break
      } catch (error) {
        if (!(error instanceof Problem) || ![404, 409].includes(error.status)) break
      }
      await new Promise(resolve => setTimeout(resolve, 750))
    }
    res.end()
  })

  app.post('/v1/browser/:id/action', async (req, res) => {
    await requireOwner(req, res)
    const key = id.parse(req.params.id)
    const mission = await store.read(key)
    if (!mission?.browserUrl || terminal(mission) || Date.now() - mission.createdAt >= 600_000) throw new Problem(409, 'Misión de navegador no activa.')
    const action = browserAction.parse(req.body)
    const frame = await browser.action(key, 'user', action)
    if (action.kind === 'decision') {
      const resource = key + '.' + action.id
      const user = requireUserId()
      if (action.choice === 'approve') {
        const result = frame.effect === 'enviado' ? 'sent' : 'uncertain'
        await store.change(key, current => {
          if (current) event(current, 'browser.submit.' + result, action.id, user)
          return { value: undefined, mission: current }
        })
        await audit.write('browser.submit', resource, result, user, 'nexo', user)
      }
      await audit.write('browser.decision', resource, action.choice)
    }
    res.json(frame)
  })
}
