import { createServer } from 'node:http'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { connectorReview } from './connectors/review-adapter.ts'
import { registerBrowserSocket } from './routes/browser.ts'

const config = loadConfig()
const server = createServer()
server.on('request', createApp(config, connectorReview, context => registerBrowserSocket(server, context)))
server.listen(Number(config.env.PORT))
