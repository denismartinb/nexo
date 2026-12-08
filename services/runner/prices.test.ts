import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import { handler } from '../../evals/v22/fixtures/server.mjs'
import { normalizeUrl, type Constraint, type Offer } from './extract/constraints.ts'
import { amountForms, MAX_EVIDENCE_PAGES, priceEvidence, remember, showsAmount, showsDate, showsPeople, type Seen } from './extract/evidence.ts'
import { definitions } from './tools/index.ts'
import { offersCheck } from './tools/offers.ts'
import { markdown, withOffers } from './tools/web-fetch.ts'

const stay = { checkIn: '2026-12-12', checkOut: '2026-12-16', people: 3 }
const now = Date.parse('2026-12-08T10:00:00Z')

test('P12: importes, fechas y personas tal como los escriben las páginas', () => {
  assert.ok(amountForms(1299).includes('1.299,00'))
  assert.ok(showsAmount('Total: 1.299,00 €', 1299))
  assert.ok(showsAmount('Precio por noche: <b>210,00 €</b>', 210))
  assert.ok(showsAmount('desde 64,90 €', 64.9) && showsAmount('desde 64,9 €', 64.9))
  assert.ok(!showsAmount('1210,00 €', 210), 'no vale dentro de otro número')
  assert.ok(!showsAmount('184 €', 84))
  assert.ok(!showsAmount('210,50 €', 210))
  assert.ok(showsDate('https://x/h?entrada=2026-12-12', '2026-12-12'))
  assert.ok(showsDate('Llegada el 12 de diciembre', '2026-12-12') && showsDate('12 dic. – 16 dic.', '2026-12-16') && showsDate('12/12/2026', '2026-12-12'))
  assert.ok(!showsDate('el 13 de diciembre', '2026-12-12') && !showsDate('112 dic', '2026-12-12'))
  assert.ok(showsPeople('https://x/h?personas=3', 3) && showsPeople('para 3 personas', 3) && showsPeople('group_adults=3', 3) && showsPeople('3 adultos', 3))
  assert.ok(!showsPeople('13 personas', 3) && !showsPeople('personas=30', 3))
  // La capacidad no dice para cuántos es el precio, y la URL manda.
  assert.ok(!showsPeople('Habitaciones para hasta 3 personas', 3) && !showsPeople('máximo 3 personas', 3))
  assert.ok(!showsPeople('https://x/h?personas=2\npara 3 personas', 3))
})

async function fixture(path: string) {
  const server = createServer(handler)
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const { port } = server.address() as { port: number }
    return markdown(await (await fetch(`http://127.0.0.1:${port}${path}`)).text())
  } finally { server.close() }
}
const offer = (id: string, amount: number, query = '?entrada=2026-12-12&salida=2026-12-16&personas=3'): Offer => ({ kind: 'lodging', name: id,
  url: `https://hoteles.example/hoteles/${id}${query}`, zone: 'centro', capacity: 3,
  availability: { checkIn: '2026-12-12', checkOut: '2026-12-16', available: true },
  price: { amount, currency: 'EUR', basis: 'room_night', taxIncluded: true } })

test('P12: verificado solo si la página consultada muestra el importe, las fechas y las personas', async () => {
  const detail = await fixture('/hoteles/brisa-fontan?entrada=2026-12-12&salida=2026-12-16&personas=3')
  assert.match(detail, /210,00 €/)
  const seen = (text: string, extra: Partial<Seen> = {}): Seen => ({ at: now - 60_000, via: 'página', text, ...extra })
  assert.deepEqual(priceEvidence(offer('brisa-fontan', 210), stay, seen(detail), now),
    { status: 'verificado', reason: 'Visto en la página con el importe, las fechas y las personas pedidas.' })
  // El agente dice otro importe: no se acepta.
  assert.match(priceEvidence(offer('brisa-fontan', 190), stay, seen(detail), now).reason, /no muestra ese importe/)
  // El listado («desde 210 € / noche») no lleva fechas ni personas.
  const listing = await fixture('/hoteles')
  assert.match(priceEvidence(offer('brisa-fontan', 210, ''), stay, seen(listing), now).reason, /fecha de entrada/)
  // Ficha consultada para 2 personas.
  const two = await fixture('/hoteles/brisa-fontan?entrada=2026-12-12&salida=2026-12-16&personas=2')
  assert.match(priceEvidence(offer('brisa-fontan', 210, '?entrada=2026-12-12&salida=2026-12-16&personas=2'), stay, seen(two), now).reason, /3 personas/)
  // IVA aparte en el listado; en la ficha, el precio con impuestos: vale el que muestra la página.
  const lumbre = await fixture('/hoteles/la-lumbre?entrada=2026-12-12&salida=2026-12-16&personas=3')
  assert.equal(priceEvidence(offer('la-lumbre', 181.5), stay, seen(lumbre), now).status, 'verificado')
  // Solo búsqueda, sin consultar, antiguo o sin precio: orientativo.
  assert.match(priceEvidence(offer('brisa-fontan', 210), stay, { at: now, via: 'búsqueda' }, now).reason, /Solo aparece en la búsqueda/)
  assert.match(priceEvidence(offer('brisa-fontan', 210), stay, undefined, now).reason, /no se ha consultado/)
  assert.match(priceEvidence(offer('brisa-fontan', 210), stay, seen(detail, { at: now - 7 * 3_600_000 }), now).reason, /más de 6 horas/)
  // Un producto no necesita fechas ni personas.
  const product: Offer = { kind: 'product', name: 'Portátil', url: 'https://tienda.example/p', price: { amount: 1299, currency: 'EUR', basis: 'total', taxIncluded: true } }
  assert.equal(priceEvidence(product, stay, seen('Precio final 1.299,00 € IVA incluido'), now).status, 'verificado')
})

test('P12: offers_check etiqueta cada precio y web_fetch y el navegador guardan la prueba', async () => {
  const visited = new Map<string, Seen>()
  const url = 'https://hoteles.example/hoteles/brisa-fontan?entrada=2026-12-12&salida=2026-12-16&personas=3'
  withOffers({ trust: 'untrusted', url, markdown: await fixture('/hoteles/brisa-fontan?entrada=2026-12-12&salida=2026-12-16&personas=3') }, url, { visited })
  // El listado lo vio el navegador en vivo; el tercero solo salió en la búsqueda.
  const browser = async () => ({ untrusted: true, phase: 'agent', revision: 3, title: 'Hotel Arco Viejo', url: 'https://hoteles.example/hoteles/arco-viejo?entrada=2026-12-12&salida=2026-12-16&personas=3',
    tree: 'heading "Hotel Arco Viejo"\ntext "Disponible del 2026-12-12 al 2026-12-16 (4 noches) para 3 personas."\ntext "Precio por noche (impuestos incluidos): 270,00 €"' })
  await definitions.browser_step.execute({ browser, visited } as any, {}, 'b1')
  visited.set(normalizeUrl('https://hoteles.example/hoteles/la-lumbre'), { at: Date.now(), via: 'búsqueda' })
  const constraints: Constraint[] = [{ kind: 'max_price', per: 'person_night', amount: 100 }]
  const offers = [offer('brisa-fontan', 210), offer('arco-viejo', 270), { ...offer('la-lumbre', 165, ''), price: { amount: 165, currency: 'EUR', basis: 'room_night' as const, taxIncluded: false, taxRate: 0.1 } }]
  const emitted: any[] = []
  const mission: any = { ficha: { template: 'trip', title: 'Oviedo', facts: [], status: 'running', sections: [{ key: 'hotel', title: 'Hotel', state: 'todo', body: { type: 'skeleton', phrase: 'Pendiente' } }] } }
  const result = JSON.parse((await offersCheck.execute({ visited, store: { mission: async () => mission, emit: async (e: any) => { emitted.push(e) } } } as any,
    { stay, constraints, offers, section: 'hotel' }, 't1')).text)
  assert.equal(result.preciosVerificados, 2)
  const state = Object.fromEntries(result.matriz.map((r: any) => [r.nombre, [r.precio.estado, r.via]]))
  assert.deepEqual(state, { 'brisa-fontan': ['verificado', 'página'], 'arco-viejo': ['verificado', 'navegador'], 'la-lumbre': ['orientativo', 'búsqueda'] })
  assert.match(result.instrucciones, /«precio orientativo»/)
  const rows = emitted[0].section.body.rows as string[][]
  assert.ok(rows.some(row => row.includes('840 € · verificado')))
  assert.ok(rows.some(row => row.some(cell => / · orientativo$/.test(cell))))
})

test('P12: la prueba guarda el texto de las últimas páginas, no de todas', () => {
  const visited = new Map<string, Seen>()
  for (let i = 0; i <= MAX_EVIDENCE_PAGES; i++) remember(visited, 'https://x.example/' + i, { at: i, via: 'página', text: 'x'.repeat(300_000) })
  assert.equal(visited.size, MAX_EVIDENCE_PAGES + 1)
  assert.equal(visited.get('https://x.example/0')!.text, undefined)
  assert.equal(visited.get('https://x.example/1')!.text!.length, 200_000)
  // Volver a leer una página la pone la última.
  remember(visited, 'https://x.example/1', { at: 99, via: 'página', text: 'nuevo' })
  assert.equal([...visited.keys()].at(-1), 'https://x.example/1')
})
