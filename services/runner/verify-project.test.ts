import assert from 'node:assert/strict'
import { test } from 'node:test'
import { designPrompt, projectSandboxLimits, verifyProject } from './verify-project.ts'
import type { RunnerWorkspace } from './workspace.ts'

function workspace(callback?: (cmd: string) => Partial<Awaited<ReturnType<RunnerWorkspace['exec']>>>) {
  const commands: string[] = []
  const uploads: unknown[] = []
  const writes = new Map<string, string | Buffer>()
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
    async writeFile(path, data) { writes.set(path, data) },
    async uploadArtifact(dir, meta) {
      uploads.push([dir, meta])
      return { uri: 'gs://nexo-test/project/dist', artifactId: 'project-v1' }
    },
  }
  return { runner, commands, uploads, writes }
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
  assert.equal(commands[0], 'npm ci --ignore-scripts --no-audit --no-fund')
  assert.match(commands[1], /50000000/)
  assert.deepEqual(commands.slice(2, 6), ['npm run typecheck', 'npm run lint', 'npm test -- --test-reporter=tap', 'npm run build'])
  assert.deepEqual(uploads, [['project/dist', { kind: 'web', title: 'Arquitectura' }]])
  assert.match(await designPrompt(), /1440.*390/)
})

test('un fallo al restaurar dependencias no pide al modelo debilitar scripts ni controles', async () => {
  const { runner, commands, uploads } = workspace(cmd => cmd.startsWith('npm ci ') ? { code: 1, stderr: 'registro temporalmente no disponible' } : {})
  await assert.rejects(verifyProject(runner, {
    cwd: 'project', template: 'web', title: 'Recuperación',
    review: async () => assert.fail('No hay captura que revisar'),
    revise: async () => assert.fail('Las dependencias ausentes no son un defecto que el modelo deba corregir'),
  }), /dependencias verificadas/)
  assert.deepEqual(commands, ['npm ci --ignore-scripts --no-audit --no-fund'])
  assert.equal(uploads.length, 0)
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
  const { runner, uploads, writes } = workspace(cmd => cmd.startsWith('node /opt/nexo/') ? { stdout: JSON.stringify({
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
  const diagnostic = JSON.parse(String(writes.get('project/.nexo-audit/verification.json')))
  assert.equal(diagnostic.round, 3)
  assert.deepEqual(diagnostic.problems, result.problems)
  assert.equal(uploads.length, 0)
})

test('si la corrección automática no se completa devuelve los problemas reales sin gastar más rondas', async () => {
  const { runner, commands, uploads } = workspace(cmd => cmd === 'npm run build' ? { code: 1, stderr: 'tabla sin scroll' } : {})
  const repairs: number[] = []
  const result = await verifyProject(runner, {
    cwd: 'project', template: 'web', title: 'Tabla',
    review: async () => assert.fail('Build no válido para autocrítica'),
    revise: async ({ round }) => { repairs.push(round); return 'incomplete' },
  })
  assert.ok(!result.ok)
  assert.equal(result.reason, 'revision_incomplete')
  assert.match(result.problems.join(' '), /tabla sin scroll/)
  assert.deepEqual(repairs, [1])
  assert.equal(commands.filter(cmd => cmd === 'npm run build').length, 1)
  assert.deepEqual(uploads, [])
})
