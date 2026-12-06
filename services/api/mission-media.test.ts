import test from 'node:test'
import assert from 'node:assert/strict'
import { checkedImage, missionImage } from './mission-media.ts'

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a9r8AAAAASUVORK5CYII=', 'base64')

test('admite imagen real y rechaza HTML, SVG, MIME falso y dimensiones desmesuradas', () => {
  assert.equal(checkedImage(png, 'image/png').type, 'image/png')
  assert.throws(() => checkedImage(png, 'image/jpeg'))
  assert.throws(() => checkedImage(Buffer.from('<svg onload="alert(1)"></svg>'), 'image/png'))
  assert.throws(() => checkedImage(Buffer.alloc(2_000_001), 'image/png'))
  const large = Buffer.from(png)
  large.writeUInt32BE(100_000, 16)
  assert.throws(() => checkedImage(large, 'image/png'))
})

test('no inicia una conexión a IP, metadatos, HTTP ni una cadena excesiva de saltos', async () => {
  for (const url of ['http://example.com/a.png', 'https://127.0.0.1/a.png', 'https://169.254.169.254/a.png', 'https://user:password@example.com/a.png']) await assert.rejects(() => missionImage(url))
  await assert.rejects(() => missionImage('https://example.com/a.png', 4))
})
