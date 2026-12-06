import { createApp } from './app.ts'
import { loadConfig } from './config.ts'
import { connectorReview } from './connectors/review-adapter.ts'

const config = loadConfig()
createApp(config, connectorReview).listen(Number(config.env.PORT))
