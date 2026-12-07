import type { RunnerWorkspace } from '../runner/workspace.ts'
import { verifyProject } from '../runner/verify-project.ts'
import type { Artifact, AttentionItem, MissionEvent } from '../../packages/contracts/src/events.ts'

type Scope = { uid: string; projectId: string; missionId: string }
type Upload = Awaited<ReturnType<RunnerWorkspace['uploadArtifact']>>
type ArtifactEvent = Extract<MissionEvent, { type: 'artifact.created' | 'artifact.updated' }>

export type AppendProjectArtifact = (input: {
  uid: string; dedupeKey: string; event: Omit<ArtifactEvent, 'seq' | 'at'>
}) => Promise<void>

export interface ProjectRunnerStorage {
  ingest(input: Scope & Upload): Promise<Artifact>
  checkout(uid: string, id: string, version: number | undefined, write: RunnerWorkspace['writeFile']): Promise<number>
}

export async function uploadProject(workspace: RunnerWorkspace, projects: ProjectRunnerStorage, scope: Scope, dir: string, title: string) {
  const output = await workspace.uploadArtifact(dir, { kind: 'web', title })
  return projects.ingest({ ...scope, ...output })
}

export async function restoreProject(workspace: RunnerWorkspace, projects: ProjectRunnerStorage, scope: Scope, version?: number, cwd = '.') {
  return projects.checkout(scope.uid, scope.projectId, version, (path, bytes) => workspace.writeFile(cwd + '/' + path, bytes))
}

const stageScript = [
  'const fs = require("node:fs"), p = require("node:path");',
  'const project = process.argv[1], stage = fs.mkdtempSync(".nexo-delivery-");',
  'const exclude = /^(node_modules|[.]git|dist|[.]nexo-audit|[.]nexo-delivery-.+|[.]npmrc|[.]env(?:[.].*)?)$/;',
  'try {',
  'fs.cpSync(p.join(project, "dist"), p.join(stage, "dist"), { recursive: true });',
  'fs.mkdirSync(p.join(stage, "source"));',
  'for (const name of fs.readdirSync(project).filter(name => !exclude.test(name))) {',
  'fs.cpSync(p.join(project, name), p.join(stage, "source", name), { recursive: true, filter: path => !exclude.test(p.basename(path)) });',
  '}',
  'fs.copyFileSync(p.join(project, ".nexo-audit", "desktop.png"), p.join(stage, "screenshot.png"));',
  'console.log(stage);',
  '} catch (error) { fs.rmSync(stage, { recursive: true, force: true }); throw error; }',
].join(' ')

export function projectBuildWorkspace(workspace: RunnerWorkspace, cwd: string, screenshot?: (bytes: Buffer) => Buffer): RunnerWorkspace {
  return {
    exec: workspace.exec.bind(workspace), readFile: workspace.readFile.bind(workspace), writeFile: workspace.writeFile.bind(workspace),
    async uploadArtifact(_dir, meta) {
      if (cwd !== '.' && !/^[\w-]+(?:\/[\w-]+)*$/.test(cwd)) throw new Error('Ruta de proyecto no válida.')
      const staged = await workspace.exec("node -e '" + stageScript + "' -- " + cwd)
      const name = staged.stdout.trim()
      if (staged.code || staged.timedOut || !/^[.]nexo-delivery-[A-Za-z0-9]+$/.test(name)) {
        throw new Error('No se pudo preparar el build verificado y sus fuentes.')
      }
      try {
        if (screenshot) {
          const path = name + '/screenshot.png'
          await workspace.writeFile(path, screenshot(await workspace.readFile(path)))
        }
        return await workspace.uploadArtifact(name, meta)
      }
      finally { await workspace.exec('rm -rf -- ' + name) }
    },
  }
}

export async function verifyAndUploadProject(
  workspace: RunnerWorkspace, projects: ProjectRunnerStorage, scope: Scope,
  options: Parameters<typeof verifyProject>[1],
  attest: (receipt: Scope & Upload) => Promise<void>,
) {
  const verified = await verifyProject(projectBuildWorkspace(workspace, options.cwd), options)
  if (!verified.ok) return verified
  const receipt = { ...scope, ...verified.artifact }
  await attest(receipt)
  return { ...verified, artifact: await projects.ingest(receipt) }
}

export function publicationAsk(append: (uid: string, item: AttentionItem) => Promise<void>) {
  return async ({ uid, missionId, approvalId, action, url, screenshotHref, version, digest }: {
    uid: string; missionId: string; approvalId: string; action: 'publish' | 'rollback';
    url: string; screenshotHref: string; version: number; digest: string
  }) => {
    const verb = action === 'rollback' ? 'Restaurar' : 'Publicar'
    await append(uid, {
      id: approvalId, missionId, kind: 'approval', title: `¿${verb} la versión ${version} en ${url}?`,
      action: { verb, target: url, summary: `Versión ${version} · SHA-256 ${digest}`, risks: ['publish'] },
      preview: { type: 'image', href: screenshotHref },
      options: [{ id: 'approve', label: verb, style: 'primary' }, { id: 'reject', label: 'No publicar', style: 'secondary' }],
      state: 'open', createdAt: Date.now(),
    })
  }
}
