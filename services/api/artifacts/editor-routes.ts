import type { Express } from 'express'
import { z } from 'zod'
import { sheetApply, canvasPatchApply, explainCell } from '../artifact-editing.ts'
import { requireUserId } from '../user-context.ts'
import { ArtifactStore } from './store.ts'
import { editorUpdates as updates, publishEditorEvent } from './editor-events.ts'
import { chooseCanvasVariant } from './canvas-variants.ts'
import { canvasContent, canvasPatch, sheetContent, sheetOps, versionInput } from './editing-schema.ts'

const summary = z.string().min(1).max(500)
export function registerEditorRoutes(app: Express, artifacts: ArtifactStore) {
  const channel = (id: string) => requireUserId() + ':' + id
  app.get('/v1/artifacts/:id/editor-events', async (req, res) => {
    await artifacts.readArtifact(String(req.params.id))
    const key = channel(String(req.params.id))
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'private, no-store', Connection: 'keep-alive' }); res.flushHeaders()
    const send = (event: unknown) => { res.write('data: ' + JSON.stringify(event) + '\n\n') }
    updates.on(key, send)
    const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 15000)
    req.on('close', () => { clearInterval(heartbeat); updates.off(key, send) })
  })
  app.get('/v1/artifacts/:id/sheet', async (req, res) => {
    const artifact = await artifacts.readArtifact(String(req.params.id), z.coerce.number().int().positive().optional().parse(req.query.version))
    res.json({ artifact, content: sheetContent.parse(artifact.content) })
  })
  app.post('/v1/artifacts/:id/sheet', async (req, res) => {
    const input = z.object({ version: versionInput, summary, ops: sheetOps }).strict().parse(req.body)
    const result = await sheetApply(artifacts, { ...input, artifactId: String(req.params.id) }, 'user')
    res.json(result)
  })
  app.post('/v1/artifacts/:id/sheet/explain', async (req, res) => {
    const { tab, a1 } = z.object({ tab: z.string().max(128), a1: z.string().regex(/^[A-Z]{1,3}[1-9]\d{0,6}$/) }).strict().parse(req.body)
    res.json(await explainCell(artifacts, String(req.params.id), tab, a1))
  })
  app.get('/v1/artifacts/:id/canvas', async (req, res) => {
    const artifact = await artifacts.readArtifact(String(req.params.id), z.coerce.number().int().positive().optional().parse(req.query.version))
    res.json({ artifact, content: canvasContent.parse(artifact.content) })
  })
  app.post('/v1/artifacts/:id/canvas', async (req, res) => {
    if (req.body?.useVariant !== undefined) {
      const input = z.object({ version: versionInput, summary, useVariant: z.string().regex(/^[\w-]{1,128}$/) }).strict().parse(req.body)
      const artifact = await artifacts.changeArtifact(String(req.params.id), input.version, input.summary, current => ({ ...current, content: chooseCanvasVariant(current.content, input.useVariant) }))
      const patch = { summary: input.summary }
      publishEditorEvent(String(req.params.id), { type: 'canvas.patch', patch, version: artifact.version })
      res.json({ artifact, patch }); return
    }
    const { version, ...patch } = canvasPatch.extend({ version: versionInput }).strict().parse(req.body)
    const result = await canvasPatchApply(artifacts, { ...patch, version, artifactId: String(req.params.id) }, 'user')
    res.json(result)
  })
  for (const kind of ['sheet', 'canvas']) app.post('/v1/artifacts/:id/' + kind + '/undo', async (req, res) => {
    const { version, restoreVersion } = z.object({ version: versionInput, restoreVersion: versionInput }).strict().parse(req.body)
    const artifact = await artifacts.restoreArtifact(String(req.params.id), restoreVersion, version)
    publishEditorEvent(String(req.params.id), { type: 'artifact.updated', artifactId: req.params.id, version: artifact.version })
    res.json({ artifact, content: artifact.content })
  })
}
