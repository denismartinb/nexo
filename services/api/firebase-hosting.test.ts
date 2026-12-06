import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { gunzipSync } from 'node:zlib'
import { FirebaseHosting } from './firebase-hosting.ts'

const site = 'nexo-sites-pruebas'
const name = 'sites/' + site + '/versions/abc1'
const api = 'https://firebasehosting.googleapis.com/v1beta1/'
const upload = 'https://upload-firebasehosting.googleapis.com/upload/' + name + '/files'
const html = '<h1>Café sintético</h1>'

test('Firebase prepara el gzip, carga por hash, finaliza y crea el release en ese orden', async () => {
  let step = 0
  let hash: string
  const hosting = new FirebaseHosting(site, { async request({ url, method, data, retry, maxRedirects }) {
    assert.equal(retry, false)
    assert.equal(maxRedirects, 0)
    switch (++step) {
    case 1:
      assert.deepEqual([url, method, data], [api + 'sites/' + site + '/versions', 'POST', {}])
      return { data: { name } }
    case 2:
      assert.equal(url, api + name + ':populateFiles')
      hash = (data as { files: Record<string, string> }).files['/index.html']
      assert.match(hash, /^[a-f0-9]{64}$/)
      return { data: { uploadUrl: upload, uploadRequiredHashes: [hash] } }
    case 3:
      assert.equal(url, upload + '/' + hash)
      assert.ok(Buffer.isBuffer(data))
      assert.equal(createHash('sha256').update(data).digest('hex'), hash)
      assert.equal(gunzipSync(data).toString(), html)
      return { data: {} }
    case 4:
      assert.deepEqual([url, method, data], [api + name + '?updateMask=status', 'PATCH', { status: 'FINALIZED' }])
      return { data: { name, status: 'FINALIZED' } }
    case 5:
    case 6:
      assert.deepEqual([new URL(url).pathname, new URL(url).searchParams.get('versionName'), method],
        ['/v1beta1/sites/' + site + '/releases', name, 'POST'])
      return { data: { version: { name } } }
    default: return assert.fail('Solicitud inesperada')
    }
  } })
  assert.equal(await hosting.publish(html), 'abc1')
  await hosting.rollback('abc1')
  assert.equal(step, 6)
})

test('Firebase no envía credenciales a una URL de carga de otro origen', async () => {
  let step = 0
  const hosting = new FirebaseHosting(site, { async request({ data }) {
    if (++step === 1) return { data: { name } }
    if (step === 2) return { data: { uploadUrl: 'https://example.org/uploads',
      uploadRequiredHashes: [Object.values((data as { files: Record<string, string> }).files)[0]] } }
    return assert.fail('No se debe cargar ni publicar nada')
  } })
  await assert.rejects(hosting.publish(html), /URL de carga no válida/)
  assert.equal(step, 2)
})

test('retirar publicación crea un release SITE_DISABLE sin subir ni borrar versiones', async () => {
  let calls = 0
  const hosting = new FirebaseHosting(site, { async request({ url, method, data }) {
    calls++
    assert.deepEqual([url, method, data], [api + 'sites/' + site + '/releases', 'POST', { type: 'SITE_DISABLE' }])
    return { data: { type: 'SITE_DISABLE' } }
  } })
  await hosting.withdraw()
  assert.equal(calls, 1)
})
