import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, writeFile } from 'node:fs/promises'
import { resolve, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { GoogleAuth } from 'google-auth-library'
import { loadConfig } from '../api/config.ts'
import { createServices } from '../api/services.ts'
import { registerRunner } from '../api/routes/runner.ts'
import { googleCredentials } from './vertex.ts'
import { startBroker } from './broker.ts'

const express = createRequire(new URL('../api/package.json', import.meta.url))('express')

const output = resolve(process.argv[2] ?? '.spike/smoke-proxy')
await mkdir(output, { recursive: true })
const config = loadConfig({ NEXO_STORE: 'memory', NEXO_ENGINE: 'runner', NEXO_AUTH_MODE: 'local' })
const context = createServices(config)
const runner = context.runner
const app = express()
registerRunner(app, runner, context)
app.use((error, _req, res, _next) => res.sendStatus(error.status ?? 400))
const server = app.listen(0, '127.0.0.1')
await once(server, 'listening')
const broker = await startBroker({
  callbacks: new URL('http://127.0.0.1:' + server.address().port), project: config.project, host: '127.0.0.1', port: 0,
  auth: new GoogleAuth({ credentials: googleCredentials(process.env.GCP_DEV19_SA_KEY), scopes: ['https://www.googleapis.com/auth/cloud-platform'] }),
})
try {
  const userId = 'local-smoke'
  const created = await runner.create(userId, randomUUID(), {
    goal: 'Compara tres proveedores de CRM para una pyme española y recomiéndame uno', attachments: [], quality: 'maxima',
  })
  const mission = await runner.read(userId, created.id)
  const workspace = join(output, 'work-' + created.id)
  const child = spawn(process.execPath, [new URL('./main.ts', import.meta.url).pathname], {
    stdio: 'inherit', env: { PATH: process.env.PATH, USER_ID: userId, MISSION_ID: created.id,
      NEXO_RUNNER_SEQ: String(mission.launchSeq), NEXO_RUNNER_TOKEN: mission.jobToken, NEXO_RUNNER_MODEL: mission.model,
      NEXO_RUNNER_STORE_URL: 'http://127.0.0.1:' + broker.port, NEXO_RUNNER_WORKSPACE: workspace },
  })
  const [code] = await once(child, 'exit')
  const final = await runner.read(userId, created.id)
  const events = await runner.store.events(userId, created.id)
  const { jobToken: _token, ...safe } = final
  await writeFile(join(output, 'result.json'), JSON.stringify({ mission: safe, events, workspace }, null, 2))
  console.log(JSON.stringify({ state: final.state, usage: final.usage, workspace, artifacts: events.filter(event => event.type === 'artifact.created').length }))
  if (code || final.state !== 'completed' || !events.some(event => event.type === 'artifact.created')) process.exitCode = 1
} finally {
  await broker.close()
  server.closeAllConnections()
  server.close()
}
