import { readdir, readFile } from 'node:fs/promises'
import type { RunnerWorkspace } from './workspace.ts'

export type ProjectCheckout = { version: number; files: { path: string; data: string }[] } | null
export const maxCheckoutBytes = 8_000_000

export function decodeProjectCheckout(checkout: Exclude<ProjectCheckout, null>) {
  if (!Number.isSafeInteger(checkout.version) || checkout.version < 1 || !Array.isArray(checkout.files) ||
      !checkout.files.length || checkout.files.length > 1000) throw new Error('Fuentes de proyecto no válidas.')
  const seen = new Set<string>()
  let total = 0
  return checkout.files.map(file => {
    if (typeof file.path !== 'string' || !/^[\w@.-]+(?:\/[\w@.-]+)*$/.test(file.path) ||
        file.path.split('/').some(part => ['.', '..', '.git', '.npmrc', 'node_modules'].includes(part) || /^\.env(?:\.|$)/.test(part)) || seen.has(file.path) ||
        typeof file.data !== 'string' || file.data.length > Math.ceil(maxCheckoutBytes / 3) * 4)
      throw new Error('Fuentes de proyecto no válidas.')
    seen.add(file.path)
    const bytes = Buffer.from(file.data, 'base64')
    if (bytes.toString('base64') !== file.data) throw new Error('Fuentes de proyecto no válidas.')
    total += bytes.length
    if (total > maxCheckoutBytes) throw new Error('Las fuentes del proyecto superan el límite de edición.')
    return { path: file.path, bytes }
  })
}

/** Only the remote, credential-free sandbox calls this; local Vertex runs cannot execute code. */
export async function prepareProjectWorkspace(workspace: RunnerWorkspace, checkout: ProjectCheckout) {
  if (checkout) {
    const files = decodeProjectCheckout(checkout)
    for (const file of files) await workspace.writeFile('project/' + file.path, file.bytes)
    return `El proyecto existente, versión ${checkout.version}, está restaurado en project/. Edítalo conservando lo que no se haya pedido cambiar; no lo regeneres desde una plantilla.`
  }
  const template = new URL('./templates/web/', import.meta.url)
  async function copy(folder: URL, prefix = '') {
    for (const entry of await readdir(folder, { withFileTypes: true })) {
      if (['node_modules', 'dist', '.git', '.nexo-audit'].includes(entry.name)) continue
      const path = prefix + entry.name
      if (entry.isDirectory()) await copy(new URL(entry.name + '/', folder), path + '/')
      else if (entry.isFile()) await workspace.writeFile('project/' + path, await readFile(new URL(entry.name, folder)))
      else throw new Error('La plantilla contiene un archivo no válido.')
    }
  }
  await copy(template)
  return 'Tienes una plantilla React/TypeScript completa en project/. Lee project/AGENTS.md. Si la misión requiere una web, adáptala y sustituye su contenido inicial; no entregues la plantilla sin personalizar. Los adjuntos están en inputs/. Usa project como cwd de shell para instalar, construir y verificar. Para entregar llama a artifact_save con path="project", template="web" y el título de la misión.'
}

/** P21 (`apps.publish`): una app que guarda datos de la persona en su navegador y se verifica usándola. */
export const APPS_GUIDE = 'Si la app guarda datos de la persona (gastos, tareas, notas…), lee project/DATA.md: usa project/src/lib/store.ts ' +
  '(versión y migraciones, exportar y borrar), avisa cuando los datos no se guardan (vista previa) y escribe project/nexo-flow.json ' +
  'con un recorrido que cree un dato, recargue y lo compruebe. El verificador ejecuta ese recorrido en un navegador real y no acepta la entrega si falla.'

/** P22 (`apps.data`): además, backend gestionado por app con acceso por email, avisos y clasificación. */
export const APPS_DATA_GUIDE = 'Nexo Data está disponible: si la app necesita datos en otro dispositivo, compartirse con otras personas, avisos ' +
  'por email o clasificar automáticamente, sigue «Datos en el servidor» de project/DATA.md: escribe project/nexo-data.json y usa ' +
  'project/src/lib/data.ts (acceso con código, exportar y borrar). Sin servidor (vista previa) funciona en el navegador con el mismo código. ' +
  'Los avisos por email solo llegan a las personas de la app y los compone el servidor: no prometas otros envíos.'
