import { z } from 'zod'
import { define, filePath, json } from './types.ts'

export const shell = define({ command: z.string().min(1).max(4000), cwd: filePath.optional() }, 'Ejecuta un comando dentro del sandbox aislado, en el workspace.',
  () => 'Ejecutando una tarea en el espacio de trabajo',
  async ({ workspace }, { command, cwd }) => json(await workspace.exec(command, { cwd, timeoutMs: 120_000 })))
