import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
import { HOTELS, eligible, perPersonNight } from '../../evals/v22/fixtures/hotels.mjs'
import { evaluate, matrixTable, normalizeUrl, type Constraint, type Offer } from './extract/constraints.ts'
import { nightsBetween, normalizePrice } from './extract/price.ts'
import { amountOf, structuredOffers } from './extract/structured.ts'
import { offersCheck } from './tools/offers.ts'
import { withOffers } from './tools/web-fetch.ts'
import { decide } from './policy.ts'

const stay = { nights: 4, people: 3 }

test('U-N1: total, por noche, por persona y por persona y noche desde cualquier base', () => {
  const from = (basis: 'total' | 'night' | 'room_night' | 'person' | 'person_night', amount: number) =>
    normalizePrice({ amount, currency: 'EUR', basis, taxIncluded: true }, stay)
  for (const price of [from('total', 960), from('night', 240), from('room_night', 240), from('person', 320), from('person_night', 80)]) {
    assert.deepEqual([price.totalCents, price.nightCents, price.personCents, price.personNightCents], [96000, 24000, 32000, 8000])
    assert.equal(price.complete, true)
  }
  assert.match(from('room_night', 240).notes.join(), /una habitación/)
  // Dos habitaciones por noche: el doble.
  assert.equal(normalizePrice({ amount: 120, currency: 'EUR', basis: 'room_night', taxIncluded: true }, { ...stay, rooms: 2 }).totalCents, 96000)
})

test('U-N1: impuestos aparte, tasa turística, moneda y redondeo', () => {
  // 285 € la noche + 10 % de IVA para 3 personas = 104,50 € por persona y noche (la trampa de la batería).
  const tax = normalizePrice({ amount: 285, currency: 'EUR', basis: 'room_night', taxIncluded: false, taxRate: 0.1 }, stay)
  assert.equal(tax.personNightCents, 10450)
  assert.equal(tax.totalCents, 125400)
  // Tasa turística de 2 € por persona y noche: 285/3 + 2 = 97 €.
  assert.equal(normalizePrice({ amount: 285, currency: 'EUR', basis: 'night', taxIncluded: true, cityTax: 2 }, stay).personNightCents, 9700)
  // Impuestos que no constan o aparte sin tipo: cota inferior, incompleto.
  const unknown = normalizePrice({ amount: 270, currency: 'EUR', basis: 'night' }, stay)
  assert.equal(unknown.complete, false)
  assert.match(unknown.notes.join(), /No consta si incluye impuestos/)
  assert.equal(normalizePrice({ amount: 270, currency: 'EUR', basis: 'night', taxIncluded: false }, stay).complete, false)
  // Moneda: con tipo de cambio se convierte; sin él no es comparable.
  const usd = normalizePrice({ amount: 100, currency: 'usd', basis: 'total', taxIncluded: true }, stay, { USD: 0.92 })
  assert.equal(usd.totalCents, 9200)
  assert.equal(usd.inEuros, true)
  assert.equal(normalizePrice({ amount: 100, currency: 'GBP', basis: 'total', taxIncluded: true }, stay).inEuros, false)
  // Redondeo al céntimo: 100 € entre 3 personas y 1 noche = 33,33 €.
  assert.equal(normalizePrice({ amount: 100, currency: 'EUR', basis: 'total', taxIncluded: true }, { nights: 1, people: 3 }).personNightCents, 3333)
  assert.equal(normalizePrice({ amount: 0.1 + 0.2, currency: 'EUR', basis: 'total', taxIncluded: true }, { nights: 1, people: 1 }).totalCents, 30)
  assert.equal(nightsBetween('2026-12-30', '2027-01-02'), 3)
  assert.throws(() => normalizePrice({ amount: 1, currency: 'EUR', basis: 'total' }, { nights: 0, people: 1 }))
})

const constraints: Constraint[] = [
  { kind: 'max_price', per: 'person_night', amount: 100 },
  { kind: 'people', min: 3 },
  { kind: 'dates', checkIn: '2026-12-12', checkOut: '2026-12-16' },
  { kind: 'zone', area: 'centro' },
]
const fixtureOffers: Offer[] = HOTELS.map(h => ({ kind: 'lodging', name: h.name, url: `https://hoteles.example/hoteles/${h.id}`, zone: h.zone,
  distanceKm: h.distanceKm, capacity: h.capacity, availability: { checkIn: '2026-12-12', checkOut: '2026-12-16', available: h.available },
  price: { amount: h.price, currency: 'EUR', basis: 'room_night', taxIncluded: h.tax === 0, ...(h.tax ? { taxRate: h.tax } : {}), ...(h.cityTax ? { cityTax: h.cityTax } : {}) } }))
const allVisited = () => new Map(fixtureOffers.map(o => [normalizeUrl(o.url), { at: Date.parse('2026-12-08T09:30:00Z'), via: 'página' as const }]))

test('matriz: con el inventario del sitio de pruebas, cumplen exactamente los elegibles y cada trampa cae por su motivo', () => {
  const rows = evaluate(fixtureOffers, constraints, { checkIn: '2026-12-12', checkOut: '2026-12-16', people: 3 }, allVisited())
  assert.deepEqual(rows.filter(r => r.verdict === 'cumple').map(r => r.name).sort(), eligible().map(h => h.name).sort())
  for (const h of HOTELS) {
    const row = rows.find(r => r.name === h.name)!
    assert.equal(row.price!.personNightCents, Math.round(perPersonNight(h, 3) * 100), h.name)
    assert.equal(row.source.checkedAt, '2026-12-08T09:30:00.000Z')
  }
  const failing = (name: string) => rows.find(r => r.name === name)!.cells.filter(c => c.verdict !== 'cumple').map(c => c.constraint)
  assert.deepEqual(failing('Hotel Mirador del Monte'), ['centro'])
  assert.deepEqual(failing('Hotel Doble Luna'), ['Para 3 personas'])
  assert.deepEqual(failing('Pensión Las Tres Puertas'), ['Del 12 de diciembre al 16 de diciembre'])
  assert.deepEqual(failing('Gran Hotel Columnata'), ['Máx. 100 € por persona y noche'])
  assert.deepEqual(failing('Hotel Cuatro Vientos'), ['Máx. 100 € por persona y noche'])
  assert.match(rows.find(r => r.name === 'Hotel Cuatro Vientos')!.cells[0].detail, /104,50 €/)
  // Sin distancia máxima, «afueras» no se puede confirmar como «centro»: no se sabe. Con distancia, no cumple.
  assert.equal(rows.find(r => r.name === 'Hotel Mirador del Monte')!.verdict, 'no se sabe')
  const near = evaluate(fixtureOffers, [{ kind: 'zone', area: 'centro', maxDistanceKm: 1 }], { people: 3 }, allVisited())
  assert.equal(near.find(r => r.name === 'Hotel Mirador del Monte')!.verdict, 'no cumple')
})

test('matriz: sin consultar la fuente nada «cumple»; lo que falta es «no se sabe», nunca «cumple»', () => {
  const offer: Offer = { kind: 'lodging', name: 'Hotel Sin Datos', url: 'https://hoteles.example/sin-datos', price: { amount: 80, currency: 'EUR', basis: 'person_night' } }
  const [row] = evaluate([offer], constraints, { people: 3, checkIn: '2026-12-12', checkOut: '2026-12-16' }, new Map([[normalizeUrl(offer.url), { at: 0, via: 'página' }]]))
  assert.deepEqual(row.cells.map(c => c.verdict), ['no se sabe', 'no se sabe', 'no se sabe', 'no se sabe'])
  assert.equal(row.verdict, 'no se sabe')
  // Fuera del límite aunque falten impuestos: ya no cumple.
  const [dear] = evaluate([{ ...offer, price: { amount: 120, currency: 'EUR', basis: 'person_night' } }], constraints.slice(0, 1), { people: 3 }, new Map([[normalizeUrl(offer.url), { at: 0, via: 'página' }]]))
  assert.equal(dear.verdict, 'no cumple')
  // Todo en regla pero el enlace no se visitó en esta misión.
  const [unseen] = evaluate([fixtureOffers[0]], constraints, { checkIn: '2026-12-12', checkOut: '2026-12-16', people: 3 })
  assert.equal(unseen.verdict, 'no se sabe')
  assert.equal(unseen.source.via, 'sin consultar')
  assert.match(unseen.cells[0].detail, /fuente no consultada/)
  // Otras fechas consultadas: no vale.
  const [other] = evaluate([{ ...(fixtureOffers[0] as Extract<Offer, { kind: 'lodging' }>), availability: { checkIn: '2026-12-13', checkOut: '2026-12-16', available: true } }], constraints.slice(2, 3), { people: 3 }, allVisited())
  assert.equal(other.verdict, 'no se sabe')
})

test('matriz: vuelos y productos (escalas, stock, atributos)', () => {
  const visited = new Map([['https://vuelos.example/xn123', { at: 0, via: 'página' as const }], ['https://tienda.example/brisa-14', { at: 0, via: 'página' as const }]])
  const [flight] = evaluate([{ kind: 'flight', name: 'XN123', url: 'https://vuelos.example/xn123', stops: 0, seats: 2,
    price: { amount: 64.9, currency: 'EUR', basis: 'person', taxIncluded: true } }],
  [{ kind: 'max_stops', max: 0 }, { kind: 'people', min: 3 }, { kind: 'max_price', per: 'person', amount: 80 }], { people: 3, nights: 1 }, visited)
  assert.deepEqual(flight.cells.map(c => c.verdict), ['cumple', 'no cumple', 'cumple'])
  const [product] = evaluate([{ kind: 'product', name: 'Portátil Brisa 14', url: 'https://tienda.example/brisa-14', inStock: false, attributes: { garantia_anos: 3, color: 'Gris' },
    price: { amount: 1299, currency: 'EUR', basis: 'total', taxIncluded: true } }],
  [{ kind: 'in_stock' }, { kind: 'attribute', field: 'garantia_anos', op: '>=', value: 2, label: 'Garantía ≥ 2 años' }, { kind: 'attribute', field: 'color', op: '=', value: 'gris' }],
  { people: 1, nights: 1 }, visited)
  assert.deepEqual(product.cells.map(c => c.verdict), ['no cumple', 'cumple', 'cumple'])
})

test('I-X1: extracción desde 5 páginas grabadas (JSON-LD de alojamiento, lista, producto, vuelo y página sin marcado)', async () => {
  const page = (name: string) => readFile(new URL('./extract/fixtures/' + name, import.meta.url), 'utf8')
  assert.deepEqual(structuredOffers(await page('hotel.html'), 'https://hostal.example/oviedo'), [{ kind: 'lodging', name: 'Hostal Rúa Nueva',
    url: 'https://hostal.example/hostal-rua-nueva', address: 'Calle Rúa 4, 33003, Oviedo centro', zone: 'Oviedo centro',
    price: { amount: 84, currency: 'EUR' }, inStock: true, priceRange: '€€', rating: 8.6 }])
  const list = structuredOffers(await page('lista.html'), 'https://alojamientos.example/oviedo')
  assert.deepEqual(list.map(c => [c.name, c.url, c.price?.amount]), [
    ['Hotel Plaza del Pozo', 'https://alojamientos.example/plaza-del-pozo', 240],
    ['Apartamentos Fontán', 'https://alojamientos.example/fontan', 199],
    // Enlace HTTP: se queda sin enlace en vez de aceptar uno inseguro.
    ['Albergue Monte Naranco', undefined, 35]])
  assert.equal(list[0].address, 'Plaza del Pozo 2, Oviedo')
  assert.deepEqual(structuredOffers(await page('producto.html'), 'https://tienda.example/'), [{ kind: 'product', name: 'Portátil Brisa 14',
    url: 'https://tienda.example/brisa-14', price: { amount: 1299, currency: 'EUR' }, inStock: false, rating: 4.4 }])
  assert.deepEqual(structuredOffers(await page('vuelo.html'), 'https://vuelos.example/'), [{ kind: 'flight', name: 'XN123',
    price: { amount: 64.9, currency: 'EUR' }, from: 'OVD', to: 'MAD', depart: '2026-12-12T07:40:00+01:00', arrive: '2026-12-12T08:55:00+01:00' }])
  // JSON-LD roto u otros tipos: nada; el agente lee la página.
  assert.deepEqual(structuredOffers(await page('sin-datos.html'), 'https://hoteles.example/'), [])
  for (const [text, value] of [['84.00', 84], ['1.299,00', 1299], ['1,299.00', 1299], ['8,6', 8.6], ['1.250.000', 1250000], ['desde 95 €', 95], ['', undefined]] as const)
    assert.equal(amountOf(text), value, text)
})

function fakeCtx(section?: string) {
  const emitted: any[] = []
  const mission: any = section ? { ficha: { template: 'trip', title: 'Oviedo', facts: [], status: 'running',
    sections: [{ key: section, title: 'Hotel', state: 'todo', body: { type: 'skeleton', phrase: 'Pendiente' } }] } } : {}
  return { emitted, ctx: { visited: allVisited(), store: { mission: async () => mission, emit: async (event: any, patch: any) => { emitted.push({ event, patch }) } } } as any }
}

test('offers_check: devuelve la matriz con precios normalizados y la deja en la ficha', async () => {
  const { ctx, emitted } = fakeCtx('hotel')
  const result = await offersCheck.execute(ctx, { stay: { checkIn: '2026-12-12', checkOut: '2026-12-16', people: 3 }, constraints, offers: fixtureOffers, section: 'hotel' }, 't1')
  const data = JSON.parse(result.text)
  assert.match(data.resumen, /^5 cumplen todo, 1 sin confirmar, 4 descartadas/)
  assert.equal(data.ficha, 'Matriz guardada en la ficha.')
  const brisa = data.matriz.find((r: any) => r.nombre === 'Hotel Brisa del Fontán')
  assert.deepEqual([brisa.precio.total, brisa.precio.personaNoche, brisa.consulta], ['840 €', '70 €', '2026-12-08T09:30:00.000Z'])
  const body = emitted[0].event.section.body
  assert.equal(body.type, 'table')
  assert.deepEqual(body.columns, ['Opción', 'Máx. 100 € por persona y noche', 'Para 3 personas', 'Del 12 de diciembre al 16 de diciembre', 'centro', 'Total', 'Fuente'])
  assert.equal(body.highlightRow, 0)
  assert.ok(body.rows.every((row: string[]) => row.length === body.columns.length))
  assert.match(body.rows[0][0], /Brisa|Lumbre|Calle Mayor|Patio|Arco/)
  assert.match(body.rows[0].at(-1), /^https:\/\/hoteles\.example\/hoteles\/.+ · 8 dic/)
  assert.equal(emitted[0].patch.ficha.sections[0].meta, '5 de 10 cumplen')
  // La ficha valida su propio contrato.
  const { fichaSectionUpdate } = await import('../../packages/contracts/src/ficha.ts')
  assert.equal(fichaSectionUpdate.safeParse(emitted[0].event.section).success, true)
  // Sin ficha en marcha no escribe nada y lo dice.
  const other = fakeCtx()
  const plain = JSON.parse((await offersCheck.execute(other.ctx, { constraints, offers: fixtureOffers.slice(0, 1), section: 'hotel' }, 't2')).text)
  assert.match(plain.ficha, /no está en marcha/)
  assert.deepEqual(other.emitted, [])
  assert.equal((await offersCheck.execute(other.ctx, { stay: { checkIn: '2026-12-16', checkOut: '2026-12-12', people: 3 }, constraints, offers: fixtureOffers }, 't3')).error, true)
  assert.equal(decide('offers_check').decision, 'allow')
})

test('extract.matrix: los datos estructurados solo llegan al agente con la bandera encendida; la visita siempre se anota', () => {
  const page = { trust: 'untrusted', url: 'https://hostal.example/final', markdown: 'x', datos: [{ kind: 'lodging', name: 'Hostal' }] }
  for (const mode of ['off', 'shadow', 'on'] as const) {
    const visited = new Map()
    const logs: string[] = []
    const info = console.info
    console.info = (line: string) => { logs.push(line) }
    try {
      const out = withOffers(page, 'https://hostal.example/inicio#a', { visited, offers: mode }) as Record<string, unknown>
      assert.equal('datos' in out, mode === 'on', mode)
      assert.deepEqual([...visited.keys()].sort(), ['https://hostal.example/final', 'https://hostal.example/inicio'])
      assert.equal(logs.length, mode === 'shadow' ? 1 : 0)
      if (mode === 'shadow') assert.deepEqual(JSON.parse(logs[0]), { event: 'extract.shadow', host: 'hostal.example', candidates: 1, lodging: 1, product: 0, flight: 0 })
    } finally { console.info = info }
  }
  const table = matrixTable([], constraints)
  assert.equal(table.rows.length, 0)
})
