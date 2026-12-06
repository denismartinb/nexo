import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once as event } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const fixture = `
  import { appendFile, readFile, writeFile } from 'node:fs/promises';
  import { once } from '${new URL('./effects.ts', import.meta.url).href}';
  const [path, mode] = process.argv.slice(1);
  const store = {
    async claim() {
      try { await writeFile(path + '/claim', '"pending"', { flag: 'wx' }); return { state: 'new' } }
      catch (error) {
        if (error.code !== 'EEXIST') throw error;
        const result = JSON.parse(await readFile(path + '/claim', 'utf8'));
        return result === 'pending' ? { state: 'pending' } : { state: 'done', result };
      }
    },
    async complete(id, result) { await writeFile(path + '/claim', JSON.stringify(result)) },
  };
  const result = await once(store, 'tool-id', async () => {
    await appendFile(path + '/effect', '1');
    if (mode === 'crash') process.kill(process.pid, 'SIGKILL');
    return { text: 'ok' };
  });
  process.stdout.write(JSON.stringify(result));
`

test('si el proceso muere tras producir un efecto, el siguiente no vuelve a ejecutarlo', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'nexo-effects-'))
  t.after(() => rm(directory, { recursive: true, force: true }))
  const launch = (mode: string) => spawn(process.execPath, ['--no-warnings', '--input-type=module', '-e', fixture, directory, mode])
  const first = launch('crash')
  assert.deepEqual(await event(first, 'exit'), [null, 'SIGKILL'])
  const second = launch('resume')
  let output = ''
  second.stdout.setEncoding('utf8').on('data', chunk => { output += chunk })
  assert.deepEqual(await event(second, 'close'), [0, null])
  assert.equal(JSON.parse(output).error, true)
  assert.equal(await readFile(join(directory, 'effect'), 'utf8'), '1')
})
