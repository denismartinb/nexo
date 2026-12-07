import { createServer } from 'node:http'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { connectorReview } from './connectors/review-adapter.ts'
import { registerBrowserSocket } from './routes/browser.ts'
import { createServices } from './services.ts'

const config = loadConfig()
const server = createServer()
const context = createServices(config, connectorReview)
registerBrowserSocket(server, context)
context.collaboration?.register(server)
server.on('request', createApp(config, undefined, context))
server.listen(Number(config.env.PORT))
