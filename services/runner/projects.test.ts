import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import { loadProjectTools, prepareProjectTools } from './projects.ts'
import { MemoryRunnerStore } from './store.ts'
import { executeTool } from './tools/index.ts'
import { LocalRunnerWorkspace } from './workspace.ts'
import { designPrompt } from './verify-project.ts'

test('la configuración por defecto carga la guía de diseño de F3 instalada', async () => {
  const actual = await loadProjectTools()
  assert.ok(actual?.instructions)
  assert.equal(actual.instructions, await designPrompt())
})

test('el enganche es opcional y delega indicaciones y verificación a la etapa F3 cuando está presente', async t => {
  const path = await mkdtemp(join(tmpdir(), 'nexo-projects-'))
  t.after(() => rm(path, { recursive: true, force: true }))
  const plugin = pathToFileURL(join(path, 'verify.mjs'))
  assert.equal(await loadProjectTools(plugin), undefined)
  await writeFile(plugin, `
    export async function designPrompt() { return 'Indicaciones F3' }
    export async function verifyProject(workspace, options) {
      await workspace.writeFile(options.cwd + '/dist/index.html', options.title)
      const challenges = await options.review({ round: 1, screenshots: { desktop: 'd', mobile: 'm' }, checklist: [] })
      if (challenges.length) { await options.revise({ round: 1, problems: challenges }); return { ok: false, problems: challenges } }
      return { ok: true, artifact: await workspace.uploadArtifact(options.cwd + '/dist', { kind: 'web', title: options.title }) }
    }
  `)
  const configured = await loadProjectTools(plugin)
  assert.equal(configured?.instructions, 'Indicaciones F3')
  const workspace = new LocalRunnerWorkspace({ root: path, uploader: async () => ({ uri: 'gs://test/project', artifactId: 'P' }) })
  const project = await prepareProjectTools(workspace, {
    review: async () => [],
    revise: async () => { assert.fail('No hay revisión pendiente') },
  }, plugin)
  const store = new MemoryRunnerStore('m1', { goal: 'Sitio', state: 'running' })
  const context = {
    store, workspace, missionId: 'm1', signal: new AbortController().signal,
    ask: async () => undefined, addSearchUsage: () => {}, search: async () => assert.fail('No requiere búsqueda'),
  }
  const input = { kind: 'web', title: 'Sitio', path: 'site', template: 'static' }
  assert.equal((await executeTool(context, 'artifact_save', 'without-plugin', input)).error, true)
  assert.deepEqual(await store.artifacts(), [])
  assert.equal((await executeTool({ ...context, project }, 'artifact_save', 'with-plugin', input)).error, undefined)
  assert.equal(store.deliveries.get('P')?.gcsPath, 'gs://test/project')
})
