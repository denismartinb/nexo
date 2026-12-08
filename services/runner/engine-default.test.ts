// P05 · Runner por defecto: navegador sin URL inicial (I-T4) y fecha, hora y zona en cada turno.
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { emptyUsage } from './budget.ts'
import { BROWSER_ANYWHERE, runMission } from './runner.ts'
import type { AgentSession } from './session.ts'
import { MemoryRunnerStore } from './store.ts'
import { executeTool } from './tools/index.ts'
import type { ToolContext } from './tools/types.ts'
import { LocalRunnerWorkspace } from './workspace.ts'

async function run(t: TestContext, options: { clock?: boolean; browserAnywhere?: boolean; browserUrl?: string; unattended?: boolean },
  turn: (prompt: string, ctx: ToolContext) => Promise<void>) {
  const work = await mkdtemp(join(tmpdir(), 'nexo-p05-'))
  t.after(() => rm(work, { recursive: true, force: true }))
  const store = new MemoryRunnerStore('m1', { goal: 'Mira el horario del tren de las 8 a Toledo', state: 'queued', usage: emptyUsage(500),
    ...(options.browserUrl ? { browserUrl: options.browserUrl } : {}) })
  const workspace = new LocalRunnerWorkspace({ root: work, uploader: async () => ({ uri: 'gs://fixture/report', artifactId: 'r1' }) })
  const requests: unknown[] = []
  const session: AgentSession = { async restore() {}, async checkpoint() { return undefined },
    async turn(prompt, ctx) { await turn(prompt, ctx); return { model: 'claude-opus-5-5', usage: {}, text: 'Hecho: sale a las 8:05.' } } }
  await runMission({ store, workspace, session, missionId: 'm1', signal: new AbortController().signal,
    clock: options.clock, browserAnywhere: options.browserAnywhere, unattended: options.unattended, now: () => new Date('2026-12-08T22:59:00Z'),
    browser: async request => { requests.push(request); return { untrusted: true, phase: 'agent', title: 'Horarios', url: 'https://tren.example/horarios', tree: '' } },
    search: async () => { throw new Error('sin red') } })
  return requests
}

test('P05 · I-T4: con el Runner por defecto el navegador está disponible sin URL inicial y se abre a mitad de misión', async t => {
  let seen = ''
  const requests = await run(t, { browserAnywhere: true }, async (prompt, ctx) => {
    seen = prompt
    assert.ok(ctx.browser, 'browser_step se ofrece')
    const opened = await executeTool(ctx, 'browser_step', 'b1', { action: { kind: 'navigate', url: 'https://tren.example/horarios' } })
    assert.ok(!opened.error)
  })
  assert.ok(seen.includes(BROWSER_ANYWHERE))
  assert.deepEqual(requests, [{ action: { kind: 'navigate', url: 'https://tren.example/horarios' } }])
})

test('P05: apagada, sin URL o en una rutina desatendida, el navegador no se ofrece ni se menciona', async t => {
  for (const options of [{}, { browserAnywhere: true, unattended: true }]) {
    let prompt = ''
    await run(t, options, async (text, ctx) => { prompt = text; assert.equal(ctx.browser, undefined) })
    assert.ok(!prompt.includes(BROWSER_ANYWHERE))
  }
  // Con URL inicial, como siempre.
  await run(t, { browserUrl: 'https://tren.example/' }, async (_text, ctx) => { assert.ok(ctx.browser) })
})

test('P05: cada turno lleva fecha, hora y zona (en el mensaje, no en las instrucciones de sistema)', async t => {
  let prompt = ''
  await run(t, { clock: true }, async text => { prompt = text })
  assert.match(prompt, /^Hoy es martes, 8 de diciembre de 2026, 23:59 en Madrid \(Europe\/Madrid, UTC\+01:00\)\.\n\nMira el horario/)
  await run(t, {}, async text => { prompt = text })
  assert.doesNotMatch(prompt, /Hoy es/)
})
