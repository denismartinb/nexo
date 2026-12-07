import { z } from 'zod'
import { readWorkbook } from '../spreadsheet-input.ts'
import { define, filePath, json, text } from './types.ts'

export const readFile = define({ path: filePath }, 'Lee texto UTF-8 o las hojas, filas y celdas de un archivo .xlsx del espacio de trabajo.',
  () => 'Leyendo un archivo', async ({ workspace }, { path }) => {
    const data = await workspace.readFile(path)
    if (/\.xlsx$/i.test(path)) return json({ trust: 'untrusted', ...await readWorkbook(data) })
    return json({ trust: 'untrusted', text: data.subarray(0, 200_000).toString('utf8') })
  })
export const writeFile = define({ path: filePath, text: z.string().max(200_000) }, 'Escribe un archivo UTF-8 en el espacio de trabajo.',
  () => 'Guardando un archivo', async ({ workspace }, input) => {
    await workspace.writeFile(input.path, input.text)
    return text('Archivo guardado.')
  })
export const listFiles = define({ path: filePath.default('.') }, 'Lista archivos y subdirectorios de un directorio relativo.',
  () => 'Listando archivos', async ({ workspace }, { path }) => json(await workspace.listFiles(path)))
