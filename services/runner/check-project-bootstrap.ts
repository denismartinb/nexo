import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { prepareProjectWorkspace } from './project-workspace.ts'
import { designPrompt } from './verify-project.ts'
import { LocalRunnerWorkspace } from './workspace.ts'

// Run in the final image as its runtime user: host tests cannot catch excluded build-context files.
export async function checkProjectBootstrap() {
  // Also exercise the runtime delivery import graph, not just the template assets.
  await import('./delivery.ts')
  const root = await mkdtemp(join(tmpdir(), 'nexo-bootstrap-check-'))
  try {
    const workspace = new LocalRunnerWorkspace({ root })
    await prepareProjectWorkspace(workspace, null)
    const pkg = JSON.parse((await workspace.readFile('project/package.json')).toString('utf8'))
    for (const script of ['build', 'typecheck', 'lint', 'test']) assert.equal(typeof pkg.scripts?.[script], 'string')
    for (const file of ['AGENTS.md', 'package-lock.json', 'index.html', 'vite.config.ts', 'tsconfig.json', 'src/App.tsx'])
      assert.ok((await workspace.readFile('project/' + file)).length > 0)
    assert.ok((await designPrompt()).length > 0)
  } finally { await rm(root, { recursive: true, force: true }) }
}

if (import.meta.main) await checkProjectBootstrap()
