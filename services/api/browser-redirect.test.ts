import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveBrowserRedirects } from './browser-redirect.ts'

const publicAddress = '8.8.8.8'
const from = 'https://example.co.uk/'

test('resuelve cinco saltos relativos o entre subdominios y fija cada conexión a la IP validada', async () => {
  const urls: string[] = []
  const final = await resolveBrowserRedirects(from, undefined, {
    resolve: async () => [publicAddress],
    probe: async (url, address) => {
      assert.equal(address, publicAddress)
      urls.push(url.href)
      if (urls.length === 1) return { status: 301, location: 'https://www.example.co.uk/2' }
      if (urls.length < 6) return { status: 302, location: './' + (urls.length + 1) + '#anchor' }
      return { status: 200 }
    },
  })
  assert.equal(final, 'https://www.example.co.uk/6#anchor')
  assert.equal(urls.length, 6)
})

test('no conecta al destino si el salto cambia de sitio, usa parámetros o no es HTTPS', async () => {
  for (const [start, location] of [
    [from, 'https://other.co.uk/'], [from, 'http://example.co.uk/'],
    [from, 'https://example.co.uk/?token=1'], [from, 'https://user@example.co.uk/'],
    [from, 'https://127.0.0.1/'], [from, 'https://example.co.uk:8080/'],
    ['https://one.github.io/', 'https://two.github.io/'],
  ]) {
    const checked: string[] = []
    await assert.rejects(resolveBrowserRedirects(start, undefined, {
      resolve: async host => { checked.push(host); return [publicAddress] },
      probe: async () => ({ status: 302, location }),
    }), { status: 400 })
    assert.deepEqual(checked, [new URL(start).hostname])
  }
})

test('vuelve a validar DNS y rechaza respuestas mixtas antes de conectarse al siguiente salto', async () => {
  let probes = 0
  await assert.rejects(resolveBrowserRedirects(from, undefined, {
    resolve: async host => host === 'example.co.uk' ? [publicAddress] : [publicAddress, '169.254.169.254'],
    probe: async () => { probes++; return { status: 302, location: 'https://www.example.co.uk/' } },
  }), { status: 400 })
  assert.equal(probes, 1)
})

test('detiene ciclos, redirecciones sin destino y cadenas de más de cinco saltos', async () => {
  for (const next of [() => from, () => undefined, (count: number) => '/' + count]) {
    let probes = 0
    await assert.rejects(resolveBrowserRedirects(from, undefined, {
      resolve: async () => [publicAddress],
      probe: async () => ({ status: 307, location: next(++probes) }),
    }), { status: 400 })
    assert.equal(probes, next(1) === '/1' ? 6 : 1)
  }
})
