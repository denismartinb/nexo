import assert from 'node:assert/strict'
import { test } from 'node:test'
import { designPrompt, projectSandboxLimits, verifyProject } from './verify-project.ts'
import type { RunnerWorkspace } from './workspace.ts'

function workspace(callback?: (cmd: string) => Partial<Awaited<ReturnType<RunnerWorkspace['exec']>>>) {
  const commands: string[] = []
  const uploads: unknown[] = []
  const runner: RunnerWorkspace = {
    async exec(cmd, options) {
      assert.equal(options?.cwd, 'project')
      assert.ok(options.timeoutMs && options.timeoutMs <= projectSandboxLimits.buildTimeoutMs)
      commands.push(cmd)
      const stdout = cmd.startsWith('node /opt/nexo/') ? JSON.stringify({
        screenshots: { desktop: '.nexo-audit/desktop.png', mobile: '.nexo-audit/mobile.png' },
        problems: [], performance: 80, accessibility: 90,
      }) : cmd === 'npm test -- --test-reporter=tap' ? '# pass 1\n' : ''
      return { code: 0, stdout, stderr: '', timedOut: false, ...callback?.(cmd) }
    },
    async readFile() { throw new Error('No se esperaba una lectura') },
    async writeFile() { throw new Error('No se esperaba una escritura') },
    async uploadArtifact(dir, meta) {
      uploads.push([dir, meta])
      return { uri: 'gs://nexo-test/project/dist', artifactId: 'project-v1' }
    },
  }
  return { runner, commands, uploads }
}

test('ejecuta todos los controles antes de subir el build y carga la guía de diseño', async () => {
  const { runner, commands, uploads } = workspace()
  const result = await verifyProject(runner, {
    cwd: 'project', template: 'web', title: 'Arquitectura',
    review: async input => {
      assert.equal(uploads.length, 0)
      assert.deepEqual(input.screenshots, { desktop: 'project/.nexo-audit/desktop.png', mobile: 'project/.nexo-audit/mobile.png' })
      assert.ok(input.checklist.includes('foco de teclado'))
      return []
    },
    revise: async () => assert.fail('No hay problemas que corregir'),
  })
  assert.equal(result.ok, true)
  assert.deepEqual(commands.slice(1, 5), ['npm run typecheck', 'npm run lint', 'npm test -- --test-reporter=tap', 'npm run build'])
  assert.match(commands[0], /50000000/)
  assert.deepEqual(uploads, [['project/dist', { kind: 'web', title: 'Arquitectura' }]])
  assert.match(await designPrompt(), /1440.*390/)
})

test('no reinicia las rondas consumidas al reintentar una verificación', async () => {
  const { runner } = workspace(cmd => cmd === 'npm run build' ? { code: 1, stderr: 'build rechazado' } : {})
  const rounds: number[] = []
  const result = await verifyProject(runner, {
    cwd: 'project', template: 'web', title: 'Estudio', startRound: 3, onRound: round => { rounds.push(round) },
    review: async () => assert.fail('Build inválido'), revise: async () => assert.fail('No quedan rondas'),
  })
  assert.equal(result.ok, false)
  assert.deepEqual(rounds, [3])
})

test('los fallos de build se envían al agente; no hay salida sin éxito tras tres rondas', async () => {
  const { runner, commands, uploads } = workspace(cmd => cmd === 'npm run build' ? { code: 1, stderr: 'dependencia ausente' } : {})
  const repairs: number[] = []
  const result = await verifyProject(runner, {
    cwd: 'project', template: 'web', title: 'Arquitectura',
    review: async () => assert.fail('Build no válido para autocrítica'),
    revise: async ({ round, problems }) => { assert.match(problems.join(' '), /dependencia ausente/); repairs.push(round) },
  })
  assert.equal(result.ok, false)
  assert.deepEqual(repairs, [1, 2])
  assert.equal(commands.filter(cmd => cmd === 'npm run build').length, 3)
  assert.deepEqual(uploads, [])
})

test('no entrega si Lighthouse o la revisión visual tienen problemas', async () => {
  const { runner, uploads } = workspace(cmd => cmd.startsWith('node /opt/nexo/') ? { stdout: JSON.stringify({
    screenshots: { desktop: '.nexo-audit/desktop.png', mobile: '.nexo-audit/mobile.png' },
    problems: ['HTTP 404'], performance: 79, accessibility: 89,
  }) } : {})
  const result = await verifyProject(runner, {
    cwd: 'project', template: 'static', title: 'Arquitectura',
    review: async () => ['Texto cortado'],
    revise: async ({ problems }) => assert.equal(problems.length, 4),
  })
  assert.ok(!result.ok)
  assert.deepEqual(result.problems, ['HTTP 404', 'Lighthouse rendimiento 79 < 80.', 'Lighthouse accesibilidad 89 < 90.', 'Texto cortado'])
  assert.equal(uploads.length, 0)
})
