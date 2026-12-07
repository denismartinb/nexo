import { lstat, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { decodeProjectCheckout, maxCheckoutBytes, type ProjectCheckout } from './project-workspace.ts'
import { LocalRunnerWorkspace } from './workspace.ts'

const filename = 'nexo-workspace.json'
const excluded = /^(?:node_modules|dist|\.git|\.npm|\.cache|\.claude|\.ssh|\.aws|\.nexo-audit|\.nexo-delivery-.+|\.npmrc|\.env(?:\..*)?)$/

/** Keep source bytes alongside the SDK profile, excluding build output and common credential paths. */
export async function saveProjectCheckpoint(profile: string, cwd: string) {
  const project = join(cwd, 'project'), target = join(profile, 'projects', filename)
  const stat = await lstat(project).catch(error => { if (error.code !== 'ENOENT') throw error })
  if (!stat) { await rm(target, { force: true }); return }
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Proyecto de sesión no válido.')
  const files: { path: string; data: string }[] = []
  let bytes = 0
  async function scan(dir: string, prefix = '') {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (excluded.test(entry.name)) continue
      const path = prefix + entry.name, absolute = join(dir, entry.name)
      if (entry.isDirectory()) await scan(absolute, path + '/')
      else if (entry.isFile()) {
        const size = (await lstat(absolute)).size
        if ((bytes += size) > maxCheckoutBytes || files.length >= 1000) throw new Error('El proyecto supera el límite de recuperación.')
        files.push({ path, data: (await readFile(absolute)).toString('base64') })
      } else throw new Error('El proyecto de sesión contiene un archivo especial.')
    }
  }
  await scan(project)
  if (!files.length) { await rm(target, { force: true }); return }
  const checkout = { version: 1, files }
  decodeProjectCheckout(checkout)
  await mkdir(join(profile, 'projects'), { recursive: true, mode: 0o700 })
  await writeFile(target, JSON.stringify(checkout), { mode: 0o600 })
}

export async function restoreProjectCheckpoint(profile: string, cwd: string) {
  const path = join(profile, 'projects', filename)
  const stat = await lstat(path).catch(error => { if (error.code !== 'ENOENT') throw error })
  if (!stat) return // Backwards compatible with SDK-only checkpoints.
  if (!stat.isFile() || stat.size > Math.ceil(maxCheckoutBytes / 3) * 4 + 1_000_000) throw new Error('Proyecto de sesión no válido.')
  const files = decodeProjectCheckout(JSON.parse(await readFile(path, 'utf8')) as Exclude<ProjectCheckout, null>)
  // Validate everything before replacing the fresh template or version checkout.
  await rm(join(cwd, 'project'), { recursive: true, force: true })
  const workspace = new LocalRunnerWorkspace({ root: cwd })
  for (const file of files) await workspace.writeFile('project/' + file.path, file.bytes)
  return true
}
