import { z } from 'zod'
import { define, filePath, json } from './types.ts'

export const shell = define({ command: z.string().min(1).max(4000), cwd: filePath.optional() }, 'Ejecuta un comando dentro del sandbox aislado, en el workspace (como mucho 120 s). El sandbox no tiene internet: solo llega al registro npm. ' +
  'curl, wget, pip, lighthouse o un navegador hacia fuera se quedan colgados hasta el límite. Para leer webs usa web_fetch o web_search; para medir el rendimiento de una web, pagespeed si está disponible.',
  () => 'Ejecutando una tarea en el espacio de trabajo',
  async ({ workspace }, { command, cwd }) => json(await workspace.exec(command, { cwd, timeoutMs: 120_000 })))
