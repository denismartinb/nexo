import { fileURLToPath } from 'node:url'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'

const config = loadConfig({
  GOOGLE_CLOUD_PROJECT: process.env.GOOGLE_CLOUD_PROJECT,
  PORT: process.env.PORT,
  NEXO_MODEL: process.env.NEXO_MODEL || undefined,
  NEXO_ANTHROPIC_VERTEX_LOCATION: process.env.NEXO_ANTHROPIC_VERTEX_LOCATION,
  NEXO_STORE: 'memory',
  NEXO_AUTH_MODE: 'local',
  NEXO_WEB_DIR: fileURLToPath(new URL('../../apps/web/dist', import.meta.url)),
})
createApp(config).listen(Number(config.env.PORT), '127.0.0.1', () => {
  console.log('Brisa: http://localhost:' + config.env.PORT)
})
