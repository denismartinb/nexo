import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { restoreProjectCheckpoint, saveProjectCheckpoint } from './project-checkpoint.ts'

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'nexo-checkpoint-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const profile = join(root, 'profile'), cwd = join(root, 'work')
  await mkdir(join(cwd, 'project'), { recursive: true })
  return { profile, cwd }
}

test('recupera los bytes posteriores al revisor, no la plantilla ni dependencias o credenciales', async t => {
  const { profile, cwd } = await fixture(t)
  await writeFile(join(cwd, 'project/App.tsx'), 'corrección del revisor')
  await writeFile(join(cwd, 'project/logo.png'), Buffer.from([137, 80, 0, 255]))
  for (const name of ['node_modules', 'dist', '.nexo-audit']) {
    await mkdir(join(cwd, 'project', name))
    await writeFile(join(cwd, 'project', name, 'ignored'), 'no incluir')
  }
  for (const name of ['.env', '.env.local', '.npmrc']) await writeFile(join(cwd, 'project', name), 'no incluir')
  await saveProjectCheckpoint(profile, cwd)
  await writeFile(join(cwd, 'project/App.tsx'), 'plantilla nueva')
  await writeFile(join(cwd, 'project/obsolete.ts'), 'no debe quedar')
  await restoreProjectCheckpoint(profile, cwd)
  assert.equal(await readFile(join(cwd, 'project/App.tsx'), 'utf8'), 'corrección del revisor')
  assert.deepEqual(await readFile(join(cwd, 'project/logo.png')), Buffer.from([137, 80, 0, 255]))
  assert.deepEqual((await readdir(join(cwd, 'project'))).sort(), ['App.tsx', 'logo.png'])
})

test('una sesión anterior sin snapshot no sustituye el proyecto; un snapshot inválido falla antes de escribir', async t => {
  const { profile, cwd } = await fixture(t)
  await writeFile(join(cwd, 'project/App.tsx'), 'original')
  await restoreProjectCheckpoint(profile, cwd)
  await mkdir(join(profile, 'projects'), { recursive: true })
  await writeFile(join(profile, 'projects/nexo-workspace.json'), JSON.stringify({ version: 1, files: [
    { path: 'App.tsx', data: Buffer.from('nuevo').toString('base64') }, { path: '../outside', data: '' },
  ] }))
  await assert.rejects(restoreProjectCheckpoint(profile, cwd))
  assert.equal(await readFile(join(cwd, 'project/App.tsx'), 'utf8'), 'original')
})

test('no sigue enlaces simbólicos al guardar las fuentes', async t => {
  const { profile, cwd } = await fixture(t)
  await writeFile(join(cwd, 'private'), 'no incluir')
  await symlink('../private', join(cwd, 'project/link'))
  await assert.rejects(saveProjectCheckpoint(profile, cwd), /archivo especial/)
})
