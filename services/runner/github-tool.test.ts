// P20 · I-T2 en el Runner: repo privado sin acceso ⇒ «Necesito algo» con el enlace; al darlo, vuelve a leer.
import assert from 'node:assert/strict'
import test from 'node:test'
import { executeTool } from './tools/index.ts'
import type { AttentionRequest, ToolContext } from './tools/types.ts'
import { MemoryRunnerStore } from './store.ts'

const needs = { ok: false, repo: 'denis/privado', necesita: 'acceso' as const, instalar: 'https://nexo.example/v1/github/install', text: 'No veo denis/privado' }
const read = { ok: true, repo: 'denis/privado', release: { tag: 'v1.2.0' }, workflows: [{ name: 'CI', last: { durationMs: 750_000 } }] }

function ctx(answers: (string | undefined)[], replies: unknown[]) {
  const asked: AttentionRequest[] = []
  const store = new MemoryRunnerStore('m', { goal: 'Cada mañana revisa mi repo denis/privado', state: 'running' })
  return { asked, ctx: { store, signal: AbortSignal.timeout(1_000), github: async () => replies.shift(),
    ask: async (_id: string, item: AttentionRequest) => { asked.push(item); const choice = answers.shift(); return choice ? { choice, by: 'user' } : undefined } } as unknown as ToolContext }
}

test('P20: github_repo no existe sin la bandera', async () => {
  const off = await executeTool({ store: new MemoryRunnerStore('m', { goal: 'x', state: 'running' }), signal: AbortSignal.timeout(1_000) } as unknown as ToolContext, 'github_repo', 'toolu_g0', { repo: 'microsoft/vscode' })
  assert.equal(off.error, true)
})

test('P20 · I-T2: repo legible ⇒ datos tal cual', async () => {
  const { ctx: c, asked } = ctx([], [read])
  const r = await executeTool(c, 'github_repo', 'toolu_g1', { repo: 'denis/privado' })
  assert.ok(!r.error)
  assert.equal(JSON.parse(r.text).release.tag, 'v1.2.0')
  assert.equal(asked.length, 0)
})

test('P20 · I-T2: sin acceso ⇒ «Necesito algo» con enlace; espera, y al darlo vuelve a leer', async () => {
  const waiting = ctx([undefined], [needs])
  const w = await executeTool(waiting.ctx, 'github_repo', 'toolu_g2', { repo: 'denis/privado' })
  assert.equal(w.waiting, true)
  const [item] = waiting.asked
  assert.equal(item.kind, 'blocker')
  assert.match(item.title, /^Necesito algo: acceso de lectura al repo denis\/privado/)
  assert.deepEqual(item.preview, { type: 'link', url: needs.instalar, label: 'Dar acceso de solo lectura en GitHub' })
  const done = ctx(['done'], [needs, read])
  const d = await executeTool(done.ctx, 'github_repo', 'toolu_g3', { repo: 'denis/privado' })
  assert.ok(!d.error)
  assert.equal(JSON.parse(d.text).workflows[0].last.durationMs, 750_000)
  const skip = ctx(['skip'], [needs])
  const s = await executeTool(skip.ctx, 'github_repo', 'toolu_g4', { repo: 'denis/privado' })
  assert.equal(s.error, true)
  assert.match(s.text, /seguir sin ese repo/)
})
