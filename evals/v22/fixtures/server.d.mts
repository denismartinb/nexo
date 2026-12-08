// Tipos del entorno de pruebas para quien lo importa desde TypeScript (runner/prices.test.ts).
import type { IncomingMessage, ServerResponse } from 'node:http'
export function handler(req: IncomingMessage, res: ServerResponse): void
