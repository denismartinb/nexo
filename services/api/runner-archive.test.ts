import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { crc32, deflateSync, gunzipSync } from 'node:zlib'
import { body, startBroker } from '../runner/broker.ts'
import { HttpRunnerObjects } from '../runner/objects.ts'
import { RunnerHttp } from '../runner/remote.ts'
import { artifactChunkSize, artifactDigest, maxRunnerObject } from '../runner/transfer.ts'
import { GoogleAuth } from 'google-auth-library'
import { validScreenshot } from '../projects/screenshot.mjs'
import { verifiedArchive } from './runner-delivery.ts'
import { readArtifactArchive } from './runner-archive.ts'

const exec = promisify(execFile)
const signature = Buffer.from('89504e470d0a1a0a', 'hex')

function pngChunk(type: string, data: Buffer) {
  const chunk = Buffer.alloc(data.length + 12)
  chunk.writeUInt32BE(data.length)
  chunk.write(type, 4)
  data.copy(chunk, 8)
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4)
  return chunk
}

function screenshot(width = 1, height = 1, pixels = Buffer.alloc(4)) {
  const header = Buffer.from('00000000000000000802000000', 'hex')
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  const data = deflateSync(pixels)
  return Buffer.concat([signature, pngChunk('IHDR', header), pngChunk('IDAT', data.subarray(0, 4)),
    pngChunk('IDAT', data.subarray(4)), pngChunk('IEND', Buffer.alloc(0))])
}

test('valida CRC, filas, dimensiones y límites de captura PNG', () => {
  const valid = screenshot()
  assert.equal(validScreenshot(valid), true)
  const corrupt = Buffer.from(valid)
  corrupt[29] ^= 1
  for (const invalid of [signature, valid.subarray(0, -1), corrupt, Buffer.concat([valid, Buffer.of(0)]),
    screenshot(0), screenshot(16_385), screenshot(4096, 4096), screenshot(1, 1, Buffer.alloc(3)),
    screenshot(1, 1, Buffer.of(5, 0, 0, 0)), screenshot(1, 1, Buffer.alloc(1_000_000)),
    Buffer.concat([valid, Buffer.alloc(16 * 1024 * 1024)])]) {
    assert.equal(validScreenshot(invalid), false)
  }
})

test('rechaza gzip inválido y un archivo comprimido por encima del límite', async () => {
  await assert.rejects(readArtifactArchive(Buffer.from([0x1f, 0x8b])), { status: 400 })
  await assert.rejects(readArtifactArchive(Buffer.alloc(52 * 1024 * 1024 + 1)), { status: 413 })
})

test('callbacks aceptan un USTAR atestado y rechazan archivos alterados y enlaces', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'nexo-runner-archive-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const files = new Map([
    ['dist/index.html', Buffer.from('<html lang="es">Contenido</html>')],
    ['source/index.html', Buffer.from('<html lang="es">Fuente</html>')],
    ['screenshot.png', screenshot()],
  ])
  await mkdir(join(dir, 'dist'))
  await mkdir(join(dir, 'source'))
  for (const [path, body] of files) await writeFile(join(dir, path), body)
  const attestation = { kind: 'web', title: 'Proyecto comprobado', sha256: artifactDigest(files) }
  await writeFile(join(dir, 'nexo-attestation.json'), JSON.stringify(attestation))
  const pack = async () => (await exec('tar', ['--format=ustar', '-czf', '-', '-C', dir, '.'], { encoding: 'buffer' })).stdout
  const valid = await verifiedArchive(await pack())
  assert.deepEqual(valid.meta, attestation)
  assert.deepEqual(valid.files.get('dist/index.html'), files.get('dist/index.html'))
  await writeFile(join(dir, 'dist/index.html'), 'contenido cambiado')
  await assert.rejects(verifiedArchive(await pack()), { status: 400, message: 'La entrega no coincide con su atestación.' })
  await writeFile(join(dir, 'dist/index.html'), files.get('dist/index.html')!)
  await symlink('../source/index.html', join(dir, 'dist/link.html'))
  await assert.rejects(verifiedArchive(await pack()), { status: 400, message: 'El archivo del entregable no es válido.' })
  await rm(join(dir, 'dist/link.html'))
  files.set('screenshot.png', signature)
  await writeFile(join(dir, 'screenshot.png'), signature)
  await writeFile(join(dir, 'nexo-attestation.json'), JSON.stringify({ ...attestation, sha256: artifactDigest(files) }))
  await assert.rejects(verifiedArchive(await pack()), { status: 400, message: 'La entrega no coincide con su atestación.' })
})

test('recibe los binarios y metadatos internos de los cuatro formatos sin confundirlos con los exportables', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'nexo-runner-formats-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  for (const [kind, extensions] of Object.entries({
    document: ['md', 'pdf', 'docx', 'html', 'json'], table: ['csv', 'xlsx', 'json'],
    chart: ['json'], slides: ['html', 'pdf', 'json'],
  })) {
    const files = new Map(extensions.map(ext => ['content.' + ext, Buffer.from(ext)]))
    for (const [name, data] of files) await writeFile(join(dir, name), data)
    await writeFile(join(dir, 'nexo-attestation.json'), JSON.stringify({ kind, sha256: artifactDigest(files) }))
    const { stdout } = await exec('tar', ['--format=ustar', '-czf', '-', '-C', dir, '.'], { encoding: 'buffer' })
    assert.equal((await verifiedArchive(stdout)).meta.kind, kind)
    for (const name of files.keys()) await rm(join(dir, name))
  }
})

test('el Job entrega un USTAR grande por el broker sin superar el límite F1 por petición', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'nexo-runner-chunks-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const content = randomBytes(artifactChunkSize + 1024)
  await writeFile(join(dir, 'content.json'), content)
  const chunks: Buffer[] = []
  const callbacks = createServer(async (req, res) => {
    try {
      const url = new URL(req.url!, 'http://localhost')
      assert.equal(url.pathname, '/internal/runner/object')
      assert.equal(url.searchParams.get('seq'), '2')
      assert.equal(req.headers['x-nexo-runner-token'], 'a'.repeat(64))
      const bytes = await body(req, maxRunnerObject)
      if (url.searchParams.has('part')) {
        assert.equal(Number(url.searchParams.get('part')), chunks.length)
        chunks.push(gunzipSync(bytes))
        res.writeHead(204).end()
        return
      }
      assert.equal(url.searchParams.get('parts'), '2')
      const result = await verifiedArchive(Buffer.concat(chunks))
      assert.deepEqual(result.files.get('content.json'), content)
      res.end(JSON.stringify({ uri: 'gs://example-bucket/immutable/2' }))
    } catch (error) {
      res.writeHead(500).end()
      throw error
    }
  })
  callbacks.listen(0, '127.0.0.1')
  await once(callbacks, 'listening')
  t.after(() => { callbacks.closeAllConnections(); callbacks.close() })
  const broker = await startBroker({ callbacks: new URL('http://127.0.0.1:' + (callbacks.address() as { port: number }).port),
    project: 'local-test', auth: new GoogleAuth(), port: 0, host: '127.0.0.1' })
  t.after(() => broker.close())
  const objects = new HttpRunnerObjects(new RunnerHttp(new URL('http://127.0.0.1:' + broker.port),
    { userId: 'owner', missionId: 'mission', seq: 2 }, 'a'.repeat(64)))
  assert.equal((await objects.delivery(dir, { kind: 'chart' })).uri, 'gs://example-bucket/immutable/2')
})
