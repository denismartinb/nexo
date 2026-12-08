import type { Express } from 'express'
import { z } from 'zod'
import { generateCanvas,htmlDigest,previewHeaders,previewHtml } from '../canvas.ts'
import { event,Problem,terminal } from '../mission.ts'
import type { ApiContext } from '../services.ts'
import { requireUserId } from '../user-context.ts'
import { generatedPreviewHeaders } from '../web-policy.ts'
import { composeDesign, designProperties, saveDesign } from '../design.ts'
import { assertLegacyWritable } from '../legacy-readonly.ts'

export function registerCanvas(app: Express, context: ApiContext) {
  const { store, audit, browser, selectModel, canvases, projectWorkspace, projectDelivery, requireOwner, id } = context
  app.use('/v1/canvas', async (req, res, next) => {
    await requireOwner(req, res)
    next()
  })
  if (context.runner) app.post(['/v1/projects/:id/rollback', '/v1/canvas/:id/generate', '/v1/canvas/:id/request', '/v1/canvas/:id/resolve'], () => {
    throw new Problem(409, 'Esta misión antigua es de solo lectura.')
  })

  app.get('/v1/canvas', (_req, res) => { res.json({ available: true }) })

  app.get('/v1/canvas/:id', async (req, res) => {
    res.json(await canvases.read(id.parse(req.params.id)))
  })

  app.get('/v1/missions/:id/design', async (req, res) => {
    const mission = await store.read(id.parse(req.params.id))
    if (!mission?.design) throw new Problem(404, 'Diseño inexistente.')
    res.set('Cache-Control', 'private, no-store').json({ revisions: mission.designs ?? [] })
  })

  app.post('/v1/missions/:id/design', async (req, res) => {
    await requireOwner(req, res)
    await assertLegacyWritable(context)
    const key = id.parse(req.params.id)
    const mission = await store.read(key)
    if (!mission?.design || mission.state !== 'completed') throw new Problem(409, 'El encargo aún no tiene un diseño disponible.')
    const current = mission.designs?.at(-1)
    const patch = designProperties.partial().extend({ version: z.number().int().nonnegative() }).strict().parse(req.body)
    if ((current?.version ?? 0) !== patch.version) throw new Problem(409, 'El diseño ha cambiado. Vuelve a intentarlo.')
    const { version, ...properties } = patch
    const design = current ?? await composeDesign(selectModel(mission), mission, 'Prepara el primer cartel según el encargo.')
    const revision = await store.change(key, saved => {
      if (!saved?.design) throw new Problem(404, 'Diseño inexistente.')
      return { value: saveDesign(saved, version, { ...design, ...properties }), mission: saved }
    })
    res.status(201).json(revision)
  })

  app.get('/v1/projects/:id/build', async (req, res) => {
    await requireOwner(req, res)
    const mission = await store.read(id.parse(req.params.id))
    if (!mission?.projectBuild) throw new Problem(404, 'No hay una compilación del proyecto.')
    const { files, logs, html } = await projectWorkspace.read(mission)
    res.json({ ...mission.projectBuild, files, logs, previewHtml: html, preview: mission.projectPreview, release: mission.projectRelease })
  })

  app.get('/v1/projects/:id/preview', async (req, res) => {
    await requireOwner(req, res)
    const mission = await store.read(id.parse(req.params.id))
    if (!mission?.projectBuild) throw new Problem(404, 'No hay una compilación del proyecto.')
    const { html } = await projectWorkspace.read(mission)
    if (!html) throw new Problem(404, 'No hay una vista previa web en este proyecto.')
    res.set(generatedPreviewHeaders).send(html)
  })

  app.get('/v1/projects/:id/screenshot', async (req, res) => {
    await requireOwner(req, res)
    const mission = await store.read(id.parse(req.params.id))
    if (!mission || !projectDelivery) throw new Problem(404, 'No hay captura verificada.')
    res.set('X-Content-Type-Options', 'nosniff').type('jpeg').send(await projectDelivery.screenshot(mission))
  })

  app.get('/v1/projects/:id/release', async (req, res) => {
    await requireOwner(req, res)
    const mission = await store.read(id.parse(req.params.id))
    if (!mission || !projectDelivery) throw new Problem(404, 'No hay una versión privada activa.')
    res.set(previewHeaders).attachment('nexo-proyecto-v' + mission.projectRelease?.active + '.html')
      .send(await projectDelivery.releasedHtml(mission))
  })

  app.post('/v1/projects/:id/rollback', async (req, res) => {
    await requireOwner(req, res)
    const target = id.parse(req.params.id)
    const { version, generation } = z.object({ version: z.number().int().positive(),
      generation: z.string().regex(/^[1-9][0-9]{0,3}$/) }).strict().parse(req.body)
    const mission = await store.read(target)
    if (!mission || !projectDelivery || !terminal(mission)) throw new Problem(409, 'El proyecto no admite cambiar de versión ahora.')
    if (mission.projectRelease?.generation !== generation) throw new Problem(409, 'La versión activa ha cambiado.')
    if (!await store.withWrites(target, async () => {
      await projectDelivery.release(mission, version)
      return true
    })) throw new Problem(404, 'Misión inexistente.')
    const release = await store.change(target, current => {
      if (!current || !terminal(current) || current.projectRelease?.generation !== generation) {
        throw new Problem(409, 'La versión activa ha cambiado.')
      }
      current.projectRelease = mission.projectRelease
      event(current, 'project.rollback', String(version), requireUserId())
      return { value: current.projectRelease, mission: current }
    })
    const user = requireUserId()
    await audit.write('project.rollback', target, String(version), user, 'nexo', user)
    res.json(release)
  })

  app.post('/v1/canvas/:id/generate', async (req, res) => {
    const key = id.parse(req.params.id)
    const mission = await store.read(key)
    if (!mission || mission.state !== 'completed') throw new Problem(409, 'Completa la misión para preparar un entregable.')
    const model = selectModel(mission)
    if (!model.prompt) throw new Problem(503, 'El modelo seleccionado no admite entregables web.')
    const content = await generateCanvas(mission, model.prompt.bind(model), browser.inspect.bind(browser))
    res.status(201).json(await canvases.save(key, content, mission.model ?? 'Gemini', Date.now()))
  })

  app.post('/v1/canvas/:id/request', async (req, res) => {
    const { version } = z.object({ version: z.number().int().positive() }).strict().parse(req.body)
    res.json(await canvases.request(id.parse(req.params.id), version))
  })

  app.post('/v1/canvas/:id/resolve', async (req, res) => {
    const { approval, choice } = z.object({ approval: z.uuid(), choice: z.enum(['approve', 'reject']) }).strict().parse(req.body)
    const key = id.parse(req.params.id)
    const canvas = await canvases.resolve(key, approval, choice)
    await audit.write('canvas.decision', key + '.' + approval, choice)
    res.json(canvas)
  })

  app.get('/v1/canvas/:id/:operation/:version', async (req, res, next) => {
    const operation = req.params.operation
    if (operation !== 'preview' && operation !== 'download') return next()
    const canvas = await canvases.read(id.parse(req.params.id))
    const version = req.params.version === 'active' ? canvas.active : z.coerce.number().int().positive().parse(req.params.version)
    const revision = canvas.revisions.find(item => item.version === version)
    if (!revision) throw new Problem(404, 'Vista privada inexistente.')
    const html = previewHtml(revision)
    if (revision.htmlDigest && revision.htmlDigest !== htmlDigest(html)) throw new Problem(409, 'La página ya no coincide con el HTML verificado.')
    if (operation === 'download') res.attachment('nexo-v' + revision.version + '.html')
    res.set(previewHeaders).type('html').send(html)
  })
}
