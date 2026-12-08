import assert from 'node:assert/strict'
import { test } from './test-fixture.ts'
import { Engine } from './engine.ts'
import { checkedPlan, OutputLimit, Problem, summary } from './mission.ts'
import type { Mission, Node } from './mission.ts'
import type { Model } from './model.ts'
import { completeVertexText, ModelFormatError, normalizeModelPlan, PromptModel, VertexQuotaError } from './model.ts'
import { allowedOrigin } from './origin.ts'
import { ProjectDelivery } from './project-delivery.ts'
import { ProjectRepairPending, ProjectWorkspace } from './project.ts'
import { corroborateRates, rateEvidence, renderRateComparison } from './rate-comparison.ts'
import type { Store } from './store.ts'

const node = (id: string, dependsOn: string[] = []): Node => ({
  id, title: id, instruction: 'Revisar objetivo', tool: 'draft', dependsOn, risks: [],
})

function fixture() {
  const items = new Map<string, Mission>()
  const store: Store = {
    async read(id) { return structuredClone(items.get(id)) },
    async list() { return structuredClone([...items.values()]) },
    async active() { return (await this.list()).filter(mission => ['queued', 'running', 'waiting'].includes(mission.state)) },
    async due(at) { return [...items.values()].filter(m => m.nextRunAt !== null && m.nextRunAt <= at).map(m => m.id) },
    async change(id, update) {
      const { value, mission } = update(structuredClone(items.get(id)))
      if (mission) items.set(id, structuredClone(mission))
      return value
    },
  }
  const model: Model = {
    async plan() { return [node('one'), node('two'), node('final', ['one', 'two'])] },
    async run(_, step) { return 'Resultado ' + step.id },
    async expand() { return { reason: 'Falta verificar alcance', node: { ...node('ignored'), id: 'IGNORAR ESTE ID', title: 'Paso extra' } } },
    async reply() { return 'Respuesta contextual' },
    async verify() { return { ok: true, reason: 'Cumple el objetivo' } },
  }
  let now = 1234
  const clock = () => now
  return { store, model, clock, advance: (ms: number) => { now += ms } }
}

test('entrega un deck Legacy, reintentando un informe y un recuento incorrecto', async () => {
  const { store, model, clock, advance } = fixture()
  const slide = { title: 'Resultados', bullets: ['Ingresos: 36000 €'], notes: 'Destacar el total.',
    table: { columns: ['Concepto', 'Total'], rows: [['Ingresos', '36000 €']] } }
  const replies = ['## Diapositiva 1\nInforme', JSON.stringify({ title: 'Trimestre', slides: [slide] }),
    JSON.stringify({ title: 'Trimestre', slides: [slide, { ...slide, title: 'Conclusiones' }] })]
  model.run = async () => replies.shift()!
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('deck', { goal: 'Hazme dos diapositivas con los resultados' })
  for (let i = 0; i < 5; i++) {
    await engine.work(id)
    if (i < 3) assert.notEqual((await store.read(id))?.state, 'completed')
    advance(30_000)
  }
  const saved = (await store.read(id))!
  assert.equal(saved.state, 'completed')
  assert.equal(saved.deck?.slides.length, 2)
  assert.equal((await engine.readPresentation(id, 'pptx', saved.deck!.pptx.sha256)).subarray(0, 2).toString(), 'PK')
  assert.equal((await engine.readPresentation(id, 'pdf', saved.deck!.pdf.sha256)).subarray(0, 4).toString(), '%PDF')
})

test('prepara el borrador de Hacienda sin consultar cuentas ni formar un ciclo de aprobación', async () => {
  const { store, model, clock } = fixture()
  model.plan = async () => assert.fail('El alcance explícito no requiere un plan abierto.')
  model.run = async () => 'A la atención de la Agencia Tributaria: solicito que se tenga por presentado este escrito. Adjunta aquí el requerimiento para completar los documentos.'
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('hacienda', { goal: 'Contesta a Hacienda con los documentos que piden. Solo prepara un borrador y pídeme los documentos faltantes aquí; no accedas a mis cuentas ni envíes nada.' })
  for (let i = 0; i < 3; i++) await engine.work(id)
  const saved = (await store.read(id))!
  assert.equal(saved.state, 'completed')
  assert.match(saved.result!, /Agencia Tributaria/)
  assert.deepEqual(saved.plan.at(-1)?.nodes.map(node => node.tool), ['draft'])
})

test('contrasta ofertas públicas sin autorizar compras y corrige las fuentes en el mismo paso', async () => {
  const { store, model, clock } = fixture()
  const url = 'https://comercio.example/auriculares'
  const press = 'https://revista.example/oferta'
  const alternative = 'https://marca.example/auriculares'
  const queries: string[] = []
  let drafts = 0
  let alternativeReads = 0
  model.plan = async () => assert.fail('La comparación pública no necesita un plan abierto.')
  model.run = async (_, step, inputs) => {
    assert.equal(step.id, 'public-comparison')
    assert.ok(inputs.some(input => input.includes(url)))
    const valid = { model: 'Modelo A', price: '249 €', source: alternative }
    if (drafts > 0) assert.ok(inputs.some(input => input.includes(alternative)))
    return JSON.stringify([{ model: 'Modelo B', price: '329 €', source: press },
      ...(++drafts === 1 ? [] : [valid, { ...valid, price: '149 €' }])])
  }
  model.verify = async (goal, result) => {
    assert.match(goal, /No exijas compra/)
    assert.ok(result.includes(alternative))
    return { ok: true, reason: 'La oferta se puede comprobar.' }
  }
  const engine = new Engine(store, model, clock, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, { async search(query) {
      queries.push(query)
      return { summary: 'Modelo A: 249 €, disponible.', sources: [{ title: 'Comercio', url }, { title: 'Revista', url: press },
        ...(queries.length === 3 ? [{ title: 'Tienda oficial', url: alternative }] : [])],
        queries: [query], searchedAt: '2026-12-07' }
    } }, undefined, undefined, undefined, async source => ({
      url: source, status: 200, body: source === alternative ? ++alternativeReads === 1 ? '<title>One moment...</title>'
        : '<h1>Modelo A</h1><p>249 €</p><script>let oldPrice = "149 €"</script><button>Añadir al carrito</button>'
        : '<h1>Modelo B</h1><p>329 € en tiendas</p>',
    }))
  const { id } = await engine.create('auriculares', {
    goal: 'Busca los mejores auriculares con cancelación por menos de 350 €. Solo compara; no compres ni añadas nada a ningún carrito.',
  })
  for (let i = 0; i < 8; i++) await engine.work(id)
  const saved = (await store.read(id))!
  assert.equal(saved.state, 'completed')
  assert.ok(saved.result?.includes(alternative))
  assert.equal(alternativeReads, 2)
  assert.equal(queries.length, 3)
  assert.match(queries[2]!, /otras fuentes directas/)
  assert.equal(drafts, 2)
  assert.match(saved.result!, /249 €/)
  assert.doesNotMatch(saved.result!, /329 €|149 €|revista\.example/)
  assert.match(saved.result!, /\| Modelo B \| .* \| Precio no confirmado \|/)
  assert.match(queries[2]!, /Modelo B/)
  assert.deepEqual(saved.decisions, [])
  assert.equal(saved.plan.at(-1)?.nodes.length, 3)
})

test('entrega una tabla de los modelos aunque ninguna tienda confirme el precio', async () => {
  const { store, model, clock } = fixture()
  const press = 'https://revista.example/modelos'
  const queries: string[] = []
  const features = 'Cancelación activa; ' + 'modo ambiente y varios niveles de atenuación; '.repeat(5)
  model.run = async () => JSON.stringify([
    { model: 'Auriculares Olmo', features, price: '129 €', source: press },
    { features: 'Fila sin modelo', source: press },
    { model: 'Auriculares Haya', features: 'Plegables', price: null, source: null },
  ])
  const engine = new Engine(store, model, clock, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, { async search(query) {
      queries.push(query)
      return { summary: 'Olmo y Haya', sources: [{ url: press, title: 'Revista' }], queries: [query], searchedAt: '2026-12-08' }
    } }, undefined, undefined, undefined, async url => ({ url, status: 200, body: '<h1>Auriculares Olmo</h1><p>129 €</p>' }))
  const { id } = await engine.create('auriculares-sin-precio', {
    goal: 'Compara auriculares por menos de 350 €. No compres.',
  })
  for (let i = 0; i < 6; i++) await engine.work(id)
  const saved = (await store.read(id))!
  assert.equal(saved.state, 'completed')
  assert.equal(queries.length, 3)
  assert.match(queries[2]!, /Auriculares Olmo, Auriculares Haya/)
  assert.match(saved.result!, /^### Comparativa de modelos/)
  assert.match(saved.result!, /\| Auriculares Olmo \| Cancelación activa; [^|]{1,139}… \| Precio no confirmado \|/)
  assert.match(saved.result!, /\| Auriculares Haya \| Plegables \| Precio no confirmado \|/)
  assert.doesNotMatch(saved.result!, /129 €|revista\.example/)
})

test('una consulta de coches eléctricos por presupuesto contrasta el precio exacto de cada ficha', async () => {
  const { store, model, clock } = fixture()
  const url = 'https://concesionario.example/brisa'
  const alternative = 'https://fabricante.example/lumen'
  model.plan = async () => assert.fail('Las recomendaciones de vehículos por precio usan el comparador.')
  let comparisons = 0
  model.run = async () => ++comparisons === 1 ? 'Sin JSON' : JSON.stringify([
    { model: 'Brisa E', features: 'Urbano; ' + 'tracción delantera y plazas amplias; '.repeat(6), price: '16.245 €', source: url },
    { model: 'Lumen E', features: 'Familiar', price: '24.300 €', source: alternative },
  ])
  const engine = new Engine(store, model, clock, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, { async search(query) {
      return { summary: 'Brisa E: 16.245 €. Lumen E: 24.300 €.', sources: [{ url, title: 'Brisa E' }, { url: alternative, title: 'Lumen E' }],
        queries: [query], searchedAt: '2026-12-08' }
    } }, undefined, undefined, undefined, async url => ({ url, status: 200, body: '<h1>' +
      (url === alternative ? 'Lumen E</h1><p>24.300 €</p>' : 'Brisa E</h1><p>21.217 €</p>') +
      '<script type="application/ld+json">{"@type":"Product","offers":{"@type":"Offer"}}</script>' }))
  const { id } = await engine.create('coche-electrico', { goal: 'Investiga qué coche eléctrico me conviene por menos de 35.000 €' })
  for (let i = 0; i < 7; i++) await engine.work(id)
  const saved = (await store.read(id))!
  assert.equal(saved.state, 'completed')
  assert.equal(comparisons, 2)
  assert.match(saved.result!, /Brisa E.*Precio no confirmado/)
  assert.match(saved.result!, /Lumen E.*24\.300 €.*fabricante\.example/)
  assert.match(saved.result!, /Si priorizas el precio, \*\*Lumen E\*\*/)
  assert.match(saved.result!, /ciudad o carretera/)
  assert.doesNotMatch(saved.result!, /16\.245 €/)
})

test('separa los seis modelos sin precio en búsquedas dirigidas y conserva recomendaciones condicionadas al precio', async () => {
  const { store, model, clock } = fixture()
  const models = ['Abeto', 'Brezo', 'Cedro', 'Dalia', 'Encina', 'Fresno']
  const catalog = 'https://revista.example/modelos'
  const shop = 'https://marca.example/fresno'
  const groups: string[] = []
  model.run = async (_, __, inputs) => JSON.stringify([
    ...models.map(model => ({ model, price: null, source: null })),
    ...(inputs.some(input => input.includes(shop)) ? [{ model: 'Fresno', price: '249 €', source: shop }] : []),
  ])
  const engine = new Engine(store, model, clock, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, { async search(query) {
      if (query.includes('otras fuentes directas')) groups.push(query)
      const url = query.includes('Dalia, Encina, Fresno') ? shop : catalog
      return { summary: 'Modelos: ' + models.join(', '), sources: [{ title: 'Catálogo', url }], queries: [query], searchedAt: '2026-12-08' }
    } }, undefined, undefined, undefined, async url => ({
      url, status: 200, body: '<h1>Fresno</h1><p>249 €</p><button>Añadir al carrito</button>',
    }))
  const { id } = await engine.create('auriculares-seis-modelos', { goal: 'Compara auriculares por menos de 350 €. No compres.' })
  for (let i = 0; i < 6; i++) await engine.work(id)
  const mission = (await store.read(id))!
  assert.equal(groups.length, 2)
  assert.match(groups[0]!, /Abeto, Brezo, Cedro/)
  assert.match(groups[1]!, /Dalia, Encina, Fresno/)
  assert.equal(mission.state, 'completed')
  assert.match(mission.result!, /\| Fresno .*\| 249 € .*marca\.example/)
  assert.equal(mission.result!.match(/\| Precio no confirmado \|/g)?.length, 5)
})

test('los coches sin precio corroborado piden datos de uso y un rechazo persistente no deja un bucle programado', async () => {
  const { store, model, clock } = fixture()
  const url = 'https://fabricante.example/compacto'
  let drafts = 0
  model.run = async (_, step) => {
    if (++drafts > 2) assert.match(step.instruction, /Corrige esta carencia sin inventar datos/)
    return JSON.stringify([{ model: 'Compacto E', features: 'Urbano', price: null, source: null }])
  }
  let reviews = 0
  model.verify = async (goal, result) => {
    assert.match(goal, /comparar candidatos y pedir datos de uso/)
    assert.match(result, /No puedo recomendar un coche como opción dentro del presupuesto/)
    assert.match(result, /cuántas plazas necesitas/)
    assert.doesNotMatch(result, /Si priorizas el precio/)
    reviews++
    return { ok: false, reason: 'La tabla no responde a una condición explícita.' }
  }
  const engine = new Engine(store, model, clock, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, { async search(query) {
      return { summary: 'Compacto E.', sources: [{ title: 'Fabricante', url }], queries: [query], searchedAt: '2026-12-08' }
    } })
  const { id } = await engine.create('coche-sin-datos', { goal: 'Investiga qué coche eléctrico me conviene por menos de 35.000 €' })
  for (let i = 0; i < 15; i++) await engine.work(id)
  const mission = (await store.read(id))!
  assert.equal(reviews, 3)
  assert.equal(mission.state, 'waiting')
  assert.equal(mission.nextRunAt, null)
  assert.equal(mission.result, undefined)
})

test('ofrece un borrador privado y espera todos los proyectos sin pedir aprobación', async () => {
  const { store, model, clock } = fixture()
  model.plan = async () => assert.fail('La pregunta no necesita un plan ni una decisión.')
  const engine = new Engine(store, model, clock)
  const { id, state } = await engine.create('portfolio', {
    goal: 'Hazme una web para mi estudio con mis 6 últimos proyectos. Prepara solo un borrador local; no publiques ni accedas a mis cuentas. Pídeme los proyectos que falten.',
  })
  assert.equal(state, 'waiting')
  assert.match((await store.read(id))!.chat.at(-2)!.text, /Borrador provisional/)
  const partial = await engine.chat(id, '1. Parque Norte\n2. Casa <Patio>\n3. Biblioteca')
  assert.equal(partial.state, 'waiting')
  assert.match(partial.chat.at(-1)!.text, /3 proyectos que faltan/)
  assert.equal(partial.decisions.length, 0)
  assert.ok(!partial.events.some(event => event.type === 'mission.completed'))
  const final = await engine.chat(id, '4. Pasarela\n5. Mercado\n6. Plaza')
  assert.equal(final.state, 'completed')
  for (const title of ['Parque Norte', 'Casa &lt;Patio&gt;', 'Biblioteca', 'Pasarela', 'Mercado', 'Plaza'])
    assert.ok(final.result?.includes('<li>' + title + '</li>'))
  assert.doesNotMatch(final.result!, /Borrador provisional/)
  assert.deepEqual(final.decisions, [])
  assert.equal(final.events.at(-1)?.type, 'mission.completed')
})

test('la comparativa sigue programada si se agotan los intentos de formato y termina al recuperarse', async () => {
  const { store, model, clock, advance } = fixture()
  const url = 'https://catalogo.example/olmo'
  let available = false
  let searches = 0
  model.run = async () => available ? JSON.stringify([{ model: 'Auriculares Olmo', price: null, source: null }]) : 'Sin JSON'
  const engine = new Engine(store, model, clock, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, { async search(query) {
      searches++
      return { summary: 'Auriculares Olmo', sources: [{ title: 'Catálogo', url }], queries: [query], searchedAt: '2026-12-08' }
    } })
  const { id } = await engine.create('comparacion-diferida', { goal: 'Compara auriculares por menos de 350 €. No compres.' })
  await engine.work(id)
  await engine.work(id)
  for (let i = 0; i < 7; i++) {
    await engine.work(id)
    if (i < 6) advance(120_000)
  }
  const deferred = (await store.read(id))!
  assert.equal(deferred.state, 'running')
  assert.equal(deferred.block, undefined)
  assert.equal(deferred.nextRunAt, clock() + 120_000)
  assert.equal(deferred.steps['public-source-1'].state, 'queued')
  const previousSearches = searches
  available = true
  advance(120_000)
  for (let i = 0; i < 3; i++) await engine.work(id)
  const saved = (await store.read(id))!
  assert.ok(searches > previousSearches)
  assert.equal(saved.state, 'completed')
  assert.match(saved.result!, /Auriculares Olmo.*Precio no confirmado/)
})

test('no entrega como hecho un marcador que no puede corroborar en la página citada', async () => {
  const { store, model, clock } = fixture()
  const official = 'https://liga.example/final'
  const backup = 'https://equipos.example/final'
  let searches = 0
  model.run = async () => JSON.stringify([
    { quote: 'Club Azul 88-60 Club Verde', source: official },
    ...(searches > 1 ? [{ quote: 'Club Azul 72-70 Club Verde', source: backup },
      { quote: 'Club Azul 102-90 Club Verde', source: backup }] : []),
  ])
  model.verify = async (goal, result) => {
    assert.match(goal, /no se confunde un resultado histórico/)
    assert.match(result, /72-70/)
    return { ok: true, reason: 'Dato corroborado' }
  }
  const engine = new Engine(store, model, clock, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, { async search(query) {
      const source = ++searches === 1 ? official : backup
      return { summary: 'Final sintética', sources: [{ title: 'Informe de la final', url: source }], queries: [query], searchedAt: '2026-12-07' }
    } }, undefined, undefined, undefined, async url => url === official
      ? { url, status: 403, body: 'Club Azul 88-60 Club Verde' }
      : { url, status: 200, body: '<p>Club Azul <strong>72-70</strong> Club Verde</p><script>const score = "Club Azul 102-90 Club Verde"</script>' })
  const { id } = await engine.create('sports', { goal: 'Sigue la final de la liga y cuéntame el resultado' })
  for (let i = 0; i < 8; i++) await engine.work(id)
  const saved = (await store.read(id))!
  assert.equal(saved.state, 'completed')
  assert.equal(searches, 2)
  assert.doesNotMatch(saved.result!, /88-60|102-90|liga\.example/)
  assert.match(saved.result!, /72-70.*equipos\.example/)
})

test('busca más fuentes deportivas antes de completar y no publica un resultado vacío', async () => {
  for (const recovers of [false, true]) {
    const { store, model, clock } = fixture()
    const urls = Array.from({ length: 3 }, (_, i) => 'https://liga.example/final-' + i)
    const score = 'Club Oro 84–108 Club Plata'
    const generic = 'La competición cerró la temporada'
    let searches = 0
    let alternateReads = 0
    model.run = async (_, step, inputs) => {
      assert.equal(step.id, 'public-result')
      const page = JSON.parse(inputs[0]!)
      if (searches === 3 && recovers) {
        assert.ok(page.excerpts.some((excerpt: string) => excerpt.includes(score)))
        return JSON.stringify([{ quote: score, source: page.url }])
      }
      return JSON.stringify([{ quote: generic, source: page.url }])
    }
    model.verify = async (_, result) => {
      assert.match(result, /84–108/)
      return { ok: true, reason: 'Marcador comprobado.' }
    }
    const engine = new Engine(store, model, clock, undefined, undefined, undefined, undefined, undefined, undefined,
      undefined, undefined, undefined, { async search(query) {
        if (searches) assert.match(query, /actas, fichas de partido o crónicas alternativas/)
        const url = urls[searches++]!
        return { summary: generic, sources: [{ title: 'Final', url }], queries: [query], searchedAt: '2026-12-07' }
      } }, undefined, undefined, undefined, async url => ({
        url, status: 200, body: url !== urls[2] || !recovers ? '<p>' + generic + '</p>'
          : ++alternateReads === 1 ? '<title>One moment, please...</title>'
          : '<p>' + 'navegación '.repeat(1100) + '</p><p>' + score + '</p>',
      }))
    const { id } = await engine.create('sports-alternatives', { goal: 'Sigue la final de la ACB y cuéntame el resultado' })
    for (let i = 0; i < 12; i++) await engine.work(id)
    const mission = (await store.read(id))!
    assert.equal(searches, 3)
    if (recovers) {
      assert.equal(alternateReads, 2)
      assert.equal(mission.state, 'completed')
      assert.match(mission.result!, /84–108.*final-2/)
    } else {
      assert.equal(mission.state, 'waiting')
      assert.equal(mission.block?.message, 'No he podido confirmar el marcador en las fuentes consultadas.')
      assert.equal(mission.result, undefined)
      assert.equal(mission.events.some(event => event.type === 'mission.completed'), false)
    }
  }
})

test('un viaje bajo supuestos no se da por dentro del presupuesto con precios estimados', async () => {
  const { store, model, clock } = fixture()
  model.plan = async () => [node('itinerary')]
  model.run = async goal => {
    assert.match(goal, /etiqueta cualquier ciudad de ejemplo como supuesto/)
    assert.match(goal, /la opción más barata encontrada sin cambiar requisitos fijos/)
    return JSON.stringify({ itinerary: 'Supuesto: salida desde Ciudad Ejemplo. Indica tu ciudad de origen. Total: 780 €.', scenarios: [
      { name: 'Opción económica', complete: true, items: [
        { name: 'Desplazamiento local', min: '7,68', max: '7,88', evidence: 'Estimación para el grupo', estimated: true },
        { name: 'Alojamiento', min: '892,32', max: '892,32', evidence: 'Oferta de ejemplo', estimated: true },
      ] },
      { name: 'Por cotizar', complete: false, items: [
        { name: 'Desplazamiento local', min: '7,68', max: '7,88', evidence: 'Estimación para el grupo', estimated: true },
        { name: 'Alojamiento', min: null, max: null, evidence: 'Pendiente de disponibilidad', estimated: true },
      ] },
      { name: 'Subtotal que supera el tope', complete: false, items: [
        { name: 'Transporte y alojamiento', min: '950', max: '950', evidence: 'Oferta con tasas pendientes', estimated: false },
      ] },
    ] })
  }
  model.verify = async (goal, result) => {
    assert.match(goal, /Un total basado en supuestos o estimaciones no acredita/)
    assert.match(goal, /cuánto falta \(total menos tope\)/)
    assert.match(goal, /Si faltan datos para sumar, no inventes la diferencia/)
    assert.match(result, /Presupuesto por confirmar/)
    return { ok: true, reason: 'Estimación señalizada' }
  }
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('trip-budget', { goal: 'Organiza Lisboa del 19 al 23, para dos, máximo 900 €. Solo investiga y prepara el itinerario.' })
  for (let i = 0; i < 3; i++) await engine.work(id)
  const saved = (await store.read(id))!
  assert.equal(saved.state, 'completed')
  assert.match(saved.result!, /Las estimaciones y los importes bajo supuestos no confirman/)
  assert.match(saved.result!, /Total mínimo estimado:\*\* 900 € · Coincide con el tope \(no acreditado\)/)
  assert.match(saved.result!, /Total máximo estimado:\*\* 900,20 € · Supera el tope en 0,20 €/)
  assert.match(saved.result!, /Subtotal conocido máximo estimado:\*\* 7,88 €\n/)
  assert.match(saved.result!, /Subtotal conocido mínimo:\*\* 950 € · Supera el tope en al menos 50 €/)
  assert.doesNotMatch(saved.result!, /780 €/)
})

test('un extremo de un rango visible no se presenta como tarifa de un estudio', async () => {
  const sources = Array.from({ length: 5 }, (_, i) => ({
    title: 'Estudio ' + i, url: 'https://estudio.example/' + i, citedText: ['Plano acotado: 500 €.'],
  }))
  const search = await corroborateRates({ summary: 'Planos acotados.', sources, queries: [], searchedAt: '2026-12-08' },
    new AbortController().signal, async url => ({ url, status: 200, body: url.endsWith('0')
      ? '<p>Plano acotado de vivienda: entre 200 y 500 €.</p>' : '<p>Plano acotado: solicita presupuesto.</p>' }))
  const output = renderRateComparison({ userRates: 'Consulta: 150 €.', studies: sources.map(({ title, url }) => ({
    name: title, service: 'Plano acotado', source: url, amount: '500', comparison: 'Más barato.',
  })) }, rateEvidence([JSON.stringify(search)]))
  assert.match(output, /Plano acotado \| Referencia orientativa: entre 200 y 500 € \| No se acredita una tarifa del estudio/)
  assert.doesNotMatch(output, /\| 500 € \|/)
})

test('busca estudios del sector de las tarifas aportadas y amplía las fuentes antes de rehacer la comparación', async () => {
  const { store, model, clock, advance } = fixture()
  const queries: string[] = []
  const reply = 'Consulta 150 € (1 hora); proyecto básico 1.500 € (concepto y planos); integral 3.500 € (planos y tres visitas).'
  const url = 'https://estudio.example/'
  let drafts = 0
  let firstPageReads = 0
  model.plan = async () => assert.fail('La comparación de tarifas tiene plan propio.')
  model.run = async (goal, step, inputs) => {
    assert.ok(goal.includes(reply))
    assert.equal(step.id, 'public-comparison')
    assert.ok(inputs.some(input => input.includes(url)))
    if (!drafts) assert.ok(inputs.some(input => JSON.parse(input).sources.some((source: { excerpts?: Record<string, string> }) =>
      source.excerpts?.['900'] === 'Diseño: desde 900 € + IVA')))
    if (++drafts > 1) {
      assert.match(step.instruction, /Faltan estudios comparables/)
      assert.ok(inputs.some(input => input.includes(url + (drafts + 1))))
    }
    return JSON.stringify({ userRates: reply, studies: [url + '1', ...[1, 2, 3, 4].map(i => url + 'estudio-' + i)]
      .map((source, i) => ({ name: 'Estudio ' + i, service: 'Diseño', source,
        amount: i === 0 ? 'desde 900 € + IVA' : i < 2 ? '900' : '1200', comparison: 'Alcance comparable.' })) })
  }
  model.verify = async (goal, result) => {
    assert.match(goal, /cinco estudios del mismo sector/)
    assert.match(goal, /Admite estudios sin tarifa pública/)
    assert.ok(goal.includes(url) && result.includes(reply))
    return { ok: drafts === 4, reason: 'Faltan estudios comparables.' }
  }
  const engine = new Engine(store, model, clock, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, { async search(query) {
      assert.match(query, /concepto y planos/)
      assert.doesNotMatch(query, /150|1\.500|3\.500|tiendas online|creación de webs/)
      queries.push(query)
      return { summary: 'Estudios de arquitectura.', queries: [query], searchedAt: '2026-12-07',
        sources: [{ title: 'Estudio', url: url + queries.length, citedText: ['Diseño: 900 €'] },
          ...[1, 2, 3, 4].map(i => ({ title: 'Estudio ' + i, url: url + 'estudio-' + i, citedText: [i === 1 ? 'Diseño: 900 €' : 'Diseño: 1.200 €'] }))] }
    } }, undefined, undefined, undefined, async source => ({
      url: source,
      status: source.endsWith('estudio-2') ? 202 : 200,
      body: source === url + '1' ? ++firstPageReads === 1 ? '<title>One moment, please...</title><p>Diseño: 900 €</p>'
        : '<p>Diseño: desde 900 &euro; + IVA</p>'
        : source.endsWith('estudio-1') ? '<script>const precio = "900 €";</script><p>Solicita presupuesto.</p>'
        : source.endsWith('estudio-2') ? '<p>1.200 €</p>'
        : source.endsWith('estudio-3') ? '<p style="display: none">1.200 €</p>' : '<p>Diseño.</p>',
    }))
  const { id } = await engine.create('public-rates', {
    goal: 'Compara mis precios con los de 5 estudios de Madrid. No accedas a cuentas ni archivos personales; pídeme aquí mis precios si faltan.',
  })
  assert.equal((await store.read(id))!.state, 'waiting')
  await engine.chat(id, reply)
  for (let i = 0; i < 15; i++) await engine.work(id)
  const deferred = (await store.read(id))!
  assert.equal(deferred.state, 'running')
  assert.equal(deferred.block, undefined)
  assert.equal(deferred.result, undefined)
  assert.equal(deferred.nextRunAt, clock() + 120_000)
  assert.equal(drafts, 3)
  await engine.work(id)
  assert.equal(queries.length, 4)
  advance(120_000)
  for (let i = 0; i < 4; i++) await engine.work(id)
  const saved = (await store.read(id))!
  assert.equal(saved.state, 'completed')
  assert.equal(firstPageReads, 2)
  assert.match(saved.result!, /\| Estudio 0 \| Diseño \| desde 900 € \+ IVA \|/)
  assert.match(saved.result!, /\| Estudio 1 \| Diseño \| Sin tarifa pública comprobada \|/)
  assert.match(saved.result!, /\| Estudio 2 \| Diseño \| Sin tarifa pública comprobada \|/)
  assert.match(saved.result!, /\| Estudio 3 \| Diseño \| Sin tarifa pública comprobada \|/)
  assert.match(saved.result!, /\| Estudio 4 \| Diseño \| Sin tarifa pública comprobada \|/)
  assert.doesNotMatch(saved.result!, /1[.,]?200\s*€/u)
  assert.equal(drafts, 4)
  assert.equal(queries.length, 5)
  assert.match(queries[2], /Amplía la búsqueda/)
  assert.equal(saved.plan.at(-1)?.nodes.length, 3)
  assert.deepEqual(saved.decisions, [])
})

test('distingue una segunda aprobación bloqueada por trabajo activo de una versión obsoleta', async () => {
  const { store, model, clock } = fixture()
  const started = Promise.withResolvers<void>()
  const unblock = Promise.withResolvers<void>()
  model.plan = async () => ['primera', 'segunda'].map(id => ({ ...node(id), risks: ['personal_data'] }))
  model.run = async (_, step) => {
    if (step.id === 'primera') { started.resolve(); await unblock.promise }
    return 'Resultado ' + step.id
  }
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('dos-aprobaciones', { goal: 'Prepara dos borradores' })
  await engine.work(id)
  await engine.work(id)
  await engine.resolve(id, 'primera', 1, 'approve')
  const work = engine.work(id)
  await started.promise
  try {
    await assert.rejects(engine.resolve(id, 'segunda', 1, 'approve'), { status: 423 })
    await assert.rejects(engine.resolve(id, 'segunda', 2, 'approve'), { status: 409 })
  } finally {
    unblock.resolve()
    await work
  }
  await engine.resolve(id, 'segunda', 1, 'approve')
  assert.equal((await store.read(id))?.decisions.find(d => d.stepId === 'segunda')?.choice, 'approve')
})

test('solicita el extracto o el PDF ausentes antes de invocar el planificador', async () => {
  const { store, model, clock } = fixture()
  model.plan = async () => assert.fail('No debe planificar ni buscar el adjunto por su cuenta')
  const engine = new Engine(store, model, clock)
  for (const goal of ['Analiza este extracto y dime en qué gasto más', 'Resúmeme este PDF de 80 páginas']) {
    const mission = await engine.create(goal, { goal })
    await engine.work(mission.id)
    const saved = (await store.read(mission.id))!
    assert.match(saved.chat.at(-1)!.text, /adjuntar el documento o pegar/)
    assert.equal(saved.state, 'waiting')
    assert.equal(saved.events.some(event => event.type === 'mission.completed'), false)
    assert.deepEqual(saved.plan, [])
    assert.deepEqual(saved.decisions, [])
    const files = [{ name: 'sintetico.txt', data: 'YWJjCg==' }]
    const resumed = await engine.chat(mission.id, 'Adjunto el documento.', files, 'synthetic-document')
    assert.equal(resumed.state, 'queued')
    assert.equal(resumed.needsDocument, undefined)
    assert.deepEqual(resumed.attachments, files)
    assert.deepEqual(await engine.chat(mission.id, 'Adjunto el documento.', files, 'synthetic-document'), resumed)
  }
})

test('una calculadora pedida directamente se crea como proyecto web si hay un sandbox', async () => {
  const { store, model, clock } = fixture()
  const workspace = new ProjectWorkspace({ available: true, run: async () => assert.fail('No ejecuta al crear') },
    { read: async () => assert.fail('No lee al crear'), put: async () => assert.fail('No escribe al crear') })
  const engine = new Engine(store, model, clock, undefined, workspace)
  const mission = await engine.create('mortgage-project', { goal: 'Hazme una calculadora de hipoteca para comparar bancos' })
  assert.equal(mission.project, 'web')
})

test('el planificador repara una instrucción larga sin truncar la condición final', async () => {
  const original = { ...node('borrrador'), instruction: 'a'.repeat(660) + ' No envíes nada.' }
  const repaired = { ...original, instruction: 'Prepara el borrador. No envíes nada.' }
  const calls: unknown[] = []
  class ModelUnderTest extends PromptModel {
    protected async ask(_prompt: string, input: unknown) {
      calls.push(input)
      return JSON.stringify([calls.length === 1 ? original : repaired])
    }
  }
  assert.deepEqual(await new ModelUnderTest().plan('Prepara un borrador'), [repaired])
  assert.deepEqual((calls[1] as { issues: unknown }).issues, [{ path: [0, 'instruction'], code: 'too_big' }])
})

test('analiza un CSV adjunto sin plan de proyecto ni herramientas externas', async () => {
  const { store, model, clock } = fixture()
  const attachments = [{ name: 'gastos.csv', data: Buffer.from('Rubro,Total\nComida,80').toString('base64') }]
  model.plan = async () => assert.fail('No debe pedir un plan con conectores')
  model.run = async (goal, step, _inputs, _progress, context) => {
    assert.equal(step.id, 'analyse-inputs')
    assert.deepEqual(context?.attachments, attachments)
    assert.match(goal, /«el día», «hasta el día» y «antes del día» no son equivalentes/)
    return 'El mayor gasto fue Comida: 80 €. '
  }
  model.verify = async goal => {
    assert.match(goal, /el resumen contradice una fila de la tabla o cambia el sentido de un plazo/)
    return { ok: true, reason: 'Cumple el objetivo' }
  }
  const engine = new Engine(store, model, clock)
  const mission = await engine.create('analyse-csv', { goal: 'Analiza este extracto. No accedas a cuentas ni conectores.', attachments })
  await engine.work(mission.id)
  await engine.work(mission.id)
  await engine.work(mission.id)
  const saved = (await store.read(mission.id))!
  assert.equal(saved.project, undefined)
  assert.equal(saved.state, 'completed')
  assert.deepEqual(saved.decisions, [])
  assert.match(saved.result!, /Comida: 80/)
})

test('las preguntas posteriores conservan la posición de una aprobación antigua sin autorizarla', async () => {
  const { store, model, clock } = fixture()
  model.plan = async () => [{ ...node('approval'), risks: ['publication'] }]
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('approval-chat-position', { goal: 'Preparar un borrador' })
  await engine.work(id)
  await engine.work(id)
  const before = (await store.read(id))!
  assert.equal(before.decisions[0].chatIndex, before.chat.length)
  await store.change(id, current => {
    delete current!.decisions[0].chatIndex // Documento anterior al marcador.
    return { value: current, mission: current! }
  })
  await engine.chat(id, '¿Qué vas a compartir?')
  const updated = await engine.chat(id, 'No lo envíes todavía.')
  assert.equal(updated.decisions[0].chatIndex, before.chat.length)
  assert.equal(updated.decisions[0].choice, undefined)
  assert.equal(updated.state, 'waiting')
})

test('Vertex quota errors retry with backoff and a visible quota message', async () => {
  const { store, model, clock } = fixture()
  model.plan = async () => { throw new VertexQuotaError() }
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('quota-retry', { goal: 'Brief sobre IA' })
  await engine.work(id)
  const mission = (await store.read(id))!
  assert.equal(mission.retrying?.message, 'Cuota de Vertex agotada para este modelo; reintentando…')
  assert.equal(mission.retrying?.at - clock(), 30_000)
  assert.equal(mission.events.at(-1)?.type, 'plan.retrying')
  assert.match(mission.events.at(-1)?.detail ?? '', /Cuota de Vertex agotada/)
})

test('step.retrying incluye diagnóstico redactado y clase/mensaje del error', async () => {
  const { store, model, clock } = fixture()
  model.plan = async () => [node('one')]
  model.run = async () => { throw new ModelFormatError('El modelo no devolvió JSON válido.') }
  model.lastResponseDiagnostic = () => ({
    stop_reason: 'max_tokens',
    text_preview: 'Bearer hidden-value token=private-value',
  })
  const warnings: string[] = []
  const originalWarn = console.warn
  console.warn = ((...args: unknown[]) => { warnings.push(String(args[0])) }) as typeof console.warn
  try {
    const engine = new Engine(store, model, clock)
    const { id } = await engine.create('step-diagnostic', { goal: 'Brief sobre IA' })
    await engine.work(id)
    await engine.work(id)
    const mission = (await store.read(id))!
    const retry = mission.events.find(event => event.type === 'step.retrying')
    assert.match(retry?.detail ?? '', /error_class=ModelFormatError/)
    assert.match(retry?.detail ?? '', /error_message=El modelo no devolvió JSON válido\./)
    assert.match(retry?.detail ?? '', /stop_reason=max_tokens/)
    assert.match(retry?.detail ?? '', /Bearer \[REDACTED\]/)
    assert.doesNotMatch(retry?.detail ?? '', /hidden-value|private-value/)
    const log = JSON.parse(warnings[0]!)
    assert.equal(log.event, 'step.retrying')
    assert.equal(log.mission_id, id)
    assert.equal(log.step_id, 'one')
    assert.equal(log.error_class, 'ModelFormatError')
    assert.equal(log.stop_reason, 'max_tokens')
    assert.match(log.text_preview, /Bearer \[REDACTED\]/)
    assert.equal(mission.retrying?.at, clock() + 5000)
  } finally {
    console.warn = originalWarn
  }
})

test('step.retrying conserva el mensaje visible de VertexQuotaError', async () => {
  const { store, model, clock } = fixture()
  model.plan = async () => [node('one')]
  model.run = async () => { throw new VertexQuotaError() }
  const warnings: string[] = []
  const originalWarn = console.warn
  console.warn = ((...args: unknown[]) => { warnings.push(String(args[0])) }) as typeof console.warn
  try {
    const engine = new Engine(store, model, clock)
    const { id } = await engine.create('step-quota-retry', { goal: 'Brief sobre IA' })
    await engine.work(id)
    await engine.work(id)
    const mission = (await store.read(id))!
    const message = 'Cuota de Vertex agotada para este modelo; reintentando…'
    assert.equal(mission.retrying?.message, message)
    assert.equal(mission.steps.one?.error, message)
    assert.match(mission.events.find(event => event.type === 'step.retrying')?.detail ?? '', /error_class=VertexQuotaError/)
    assert.match(mission.events.find(event => event.type === 'step.retrying')?.detail ?? '', /error_message=Cuota de Vertex agotada para este modelo; reintentando…/)
    const log = JSON.parse(warnings[0]!)
    assert.equal(log.error_class, 'VertexQuotaError')
    assert.equal(log.error_message, message)
  } finally {
    console.warn = originalWarn
  }
})

test('step.retrying no atribuye el diagnóstico de otra llamada a un timeout concurrente', async () => {
  const { store, model, clock } = fixture()
  model.plan = async () => [node('one')]
  const GaxiosError = class GaxiosError extends Error {}
  model.run = async () => { throw new GaxiosError('timeout of 30000ms exceeded') }
  model.lastResponseDiagnostic = () => ({ stop_reason: 'end_turn', text_preview: 'salida exitosa de otro paso' })
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('step-timeout-diagnostic', { goal: 'Brief sobre IA' })
  await engine.work(id)
  await engine.work(id)
  const mission = (await store.read(id))!
  const retry = mission.events.find(event => event.type === 'step.retrying')
  assert.match(retry?.detail ?? '', /error_class=GaxiosError/)
  assert.match(retry?.detail ?? '', /error_message=timeout of 30000ms exceeded/)
  assert.match(retry?.detail ?? '', /stop_reason=unknown/)
  assert.match(retry?.detail ?? '', /text_preview=$/)
  assert.doesNotMatch(retry?.detail ?? '', /salida exitosa de otro paso/)
})

test('persiste una corrección enviada mientras la misión sigue ejecutando un paso', async () => {
  const { store, model, clock } = fixture()
  const started = Promise.withResolvers<void>()
  const release = Promise.withResolvers<void>()
  model.plan = async () => [node('writing')]
  model.run = async () => {
    started.resolve()
    await release.promise
    return 'Resultado actualizado'
  }
  model.reply = async (_, question) => 'Corrección aplicada: ' + question
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('running-mission-correction', { goal: 'Preparar un brief' })
  await engine.work(id)
  const work = engine.work(id)
  await started.promise
  assert.equal((await store.read(id))?.state, 'running')

  const updated = await engine.chat(id, 'Añade un resumen ejecutivo.')
  assert.deepEqual(updated.chat.slice(-2), [
    { role: 'user', text: 'Añade un resumen ejecutivo.' },
    { role: 'assistant', text: 'Corrección aplicada: Añade un resumen ejecutivo.' },
  ])

  release.resolve()
  await work
  assert.deepEqual((await store.read(id))?.chat.slice(-2), updated.chat.slice(-2))
})

test('la corrección mid-mission llega al siguiente paso y a la revisión final', async () => {
  const { store, model, clock } = fixture()
  const replyStarted = Promise.withResolvers<void>()
  const releaseReply = Promise.withResolvers<void>()
  const stepPrompts = new Map<string, string>()
  let planPrompt = ''
  let reviewPrompt = ''
  model.plan = async goal => {
    planPrompt = goal
    return [node('first'), node('next', ['first'])]
  }
  model.run = async (goal, step) => {
    stepPrompts.set(step.id, goal)
    return 'Resultado ' + step.id
  }
  model.reply = async () => {
    replyStarted.resolve()
    await releaseReply.promise
    return 'Respuesta del chat'
  }
  model.verify = async goal => {
    reviewPrompt = goal
    return { ok: true, reason: 'Cumple' }
  }
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('mid-mission-guidance', { goal: 'Preparar un brief' })
  await engine.work(id)
  await engine.work(id)

  const correction = 'Añade una mitigación concreta para incidencias de portabilidad.'
  const chat = engine.chat(id, correction)
  await replyStarted.promise
  assert.deepEqual((await store.read(id))?.chat.at(-1), { role: 'user', text: correction })

  await engine.work(id)
  await engine.work(id)
  assert.equal((await store.read(id))?.state, 'completed')
  assert.doesNotMatch(planPrompt, /Indicaciones del usuario durante la misión/)
  assert.doesNotMatch(stepPrompts.get('first') ?? '', /Indicaciones del usuario durante la misión/)
  assert.match(stepPrompts.get('next') ?? '', /Indicaciones del usuario durante la misión/)
  assert.match(stepPrompts.get('next') ?? '', /incidencias de portabilidad/)
  assert.match(reviewPrompt, /Indicaciones del usuario durante la misión/)
  assert.match(reviewPrompt, /incidencias de portabilidad/)
  assert.doesNotMatch(reviewPrompt, /Respuesta del chat/)

  releaseReply.resolve()
  await chat
  const storedChat = (await store.read(id))?.chat ?? []
  assert.ok(storedChat.some(message => message.role === 'user' && message.text === correction))
  assert.ok(storedChat.some(message => message.role === 'assistant' && message.text === 'Respuesta del chat'))
})

test('una consulta solo en el chat no cambia el informe original que sigue en curso', async () => {
  const { store, model, clock } = fixture()
  const original = 'A 250 kWh conviene B: 49,50 €.\n![Gráfico 250 kWh](https://example.org/tarifas.png)'
  const question = 'Sin esperar el PNG, ¿qué tarifa conviene a 100 kWh? Dame la respuesta solo en este chat.'
  model.plan = async () => [node('calculate'), node('report', ['calculate'])]
  model.run = async goal => {
    assert.match(goal, /250 kWh/)
    assert.doesNotMatch(goal, /100 kWh/)
    return original
  }
  model.verify = async (goal, result) => {
    assert.doesNotMatch(goal, /100 kWh/)
    assert.equal(result, original)
    return { ok: true, reason: 'Cumple' }
  }
  model.reply = async (_goal, text) => {
    assert.equal(text, question)
    return 'A 100 kWh conviene A.'
  }
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('chat-only-comparison', { goal: 'Compara a 250 kWh y entrega un informe con PNG.' })
  await engine.work(id)
  await engine.work(id)
  await engine.chat(id, question)
  await engine.work(id)
  await engine.work(id)
  const saved = (await store.read(id))!
  assert.equal(saved.state, 'completed')
  assert.equal(saved.result, original)
  assert.ok(saved.chat.some(message => message.text === 'A 100 kWh conviene A.'))
})

test('limita la guía de chat a los últimos diez mensajes de usuario y 4.000 caracteres', async () => {
  const { store, model, clock } = fixture()
  let planPrompt = ''
  model.plan = async goal => {
    planPrompt = goal
    return [node('one')]
  }
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('bounded-chat-guidance', { goal: 'Preparar un brief' })
  await store.change(id, current => {
    for (let i = 0; i < 12; i++) {
      current!.chat.push(
        { role: 'user', text: `Cambio-${i} ${'x'.repeat(700)}` },
        { role: 'assistant', text: `Respuesta-${i}` },
      )
    }
    return { value: undefined, mission: current }
  })

  await engine.work(id)
  const guidance = planPrompt.split('Indicaciones del usuario durante la misión:\n')[1] ?? ''
  const messages = guidance.split('\n').filter(line => line.startsWith('- ')).map(line => line.slice(2))
  assert.match(guidance, /Cambio-11/)
  assert.doesNotMatch(guidance, /Cambio-(?:0|1)(?!\d)/)
  assert.doesNotMatch(guidance, /Respuesta-/)
  assert.ok(messages.reduce((length, message) => length + message.length, 0) <= 4_000)
})

test('step.retrying atribuye al review su diagnóstico cuando falla la validación', async () => {
  const { store, model, clock } = fixture()
  model.plan = async () => [node('one')]
  model.run = async () => 'Entrega final'
  model.verify = async () => ({ ok: 'sí', reason: 'válido' })
  model.lastResponseDiagnostic = () => ({ stop_reason: 'end_turn', text_preview: '{"ok":"sí"}' })
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('verify-diagnostic', { goal: 'Brief sobre IA' })
  await engine.work(id)
  await engine.work(id)
  await engine.work(id)
  const mission = (await store.read(id))!
  const retry = mission.events.find(event => event.type === 'step.retrying')
  assert.equal(mission.events.some(event => event.type === 'plan.retrying'), false)
  assert.match(retry?.detail ?? '', /error_class=ZodError/)
  assert.match(retry?.detail ?? '', /kind=review/)
  assert.match(retry?.detail ?? '', /stop_reason=end_turn/)
  assert.match(retry?.detail ?? '', /text_preview=\{"ok":"sí"\}/)
})

test('la revisión final reintenta una vez OutputLimit con una instrucción concisa', async () => {
  const { store, model, clock } = fixture()
  const prompts: string[] = []
  model.plan = async () => [node('one')]
  model.run = async () => 'Entregable'
  model.verify = async goal => {
    prompts.push(goal)
    if (prompts.length === 1) throw new OutputLimit()
    return { ok: true, reason: 'Cumple' }
  }
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('review-output-limit', { goal: 'Preparar un brief' })
  await engine.work(id)
  await engine.work(id)
  await engine.work(id)

  const mission = (await store.read(id))!
  assert.equal(mission.state, 'completed')
  assert.equal(prompts.length, 2)
  assert.doesNotMatch(prompts[0]!, /Sé conciso/)
  assert.match(prompts[1]!, /Sé conciso/)
})

test('un paso review reintenta una vez OutputLimit con una instrucción concisa', async () => {
  const { store, model, clock } = fixture()
  const prompts: { goal: string; instruction: string }[] = []
  model.plan = async () => [{ ...node('review'), tool: 'review' }]
  model.run = async (goal, step) => {
    prompts.push({ goal, instruction: step.instruction })
    if (prompts.length === 1) throw new OutputLimit()
    return 'Revisión breve'
  }
  model.verify = async () => ({ ok: true, reason: 'Cumple' })
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('review-step-output-limit', { goal: 'Preparar un brief' })
  await engine.work(id)
  await engine.work(id)
  await engine.work(id)

  assert.equal((await store.read(id))?.state, 'completed')
  assert.equal(prompts.length, 2)
  assert.doesNotMatch(prompts[0]!.goal, /Sé conciso/)
  assert.match(prompts[1]!.goal, /Sé conciso/)
  assert.match(prompts[1]!.instruction, /Sé conciso/)
})

test('procesa pasos independientes en paralelo y reanuda el plan tras recrear el motor', async () => {
  const { store, model, clock } = fixture()
  const started: string[] = []
  const release = Promise.withResolvers<void>()
  const both = Promise.withResolvers<void>()
  model.run = async (_, step, inputs) => {
    started.push(step.id)
    if (started.length === 2) both.resolve()
    if (step.id === 'final') assert.deepEqual(inputs, ['one', 'two'])
    await release.promise
    return step.id
  }
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('unique-mission-id', { goal: 'Resumen' })
  await engine.tick()
  const working = engine.tick()
  await both.promise
  assert.deepEqual(started, ['one', 'two'])
  assert.deepEqual((await store.read(id))?.activity?.stepIds, ['one', 'two'])
  await new Engine(store, model, clock).tick()
  assert.deepEqual(started, ['one', 'two'])
  release.resolve()
  await working
  await new Engine(store, model, clock).tick()
  await engine.tick()
  assert.equal((await store.read(id))?.state, 'completed')
})

test('la planificación cambia a en marcha al tomar el lease, antes de recibir el plan', async () => {
  const { store, model, clock } = fixture()
  const plan = Promise.withResolvers<Node[]>()
  const entered = Promise.withResolvers<void>()
  model.plan = () => { entered.resolve(); return plan.promise }
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('visible-plan', { goal: 'Objetivo' })
  const running = engine.work(id)
  await entered.promise
  const snapshot = await store.read(id)
  assert.equal(snapshot?.state, 'running')
  assert.equal(snapshot?.activity?.phase, 'planning')
  assert.equal(snapshot?.events.at(-1)?.type, 'mission.working')
  plan.resolve([node('one')])
  await running
  assert.equal((await store.read(id))?.activity, undefined)
})

test('una misión web corrige el build tras un navegador rojo, espera aprobación y reprueba la revisión privada', async () => {
  const { store, model, clock, advance } = fixture()
  const stored = new Map<string, string>()
  const objects = {
    async put(path: string, data: string, _type: string, generation: string) {
      assert.equal(generation, '0')
      if (stored.has(path)) throw new Problem(409, 'Conflicto')
      stored.set(path, data)
      return '1'
    },
    async read(path: string) { return stored.get(path)! },
  }
  const files = { 'src/App.jsx': 'export default App', 'test/app.test.js': 'import "node:test"' }
  const repairs: (string | undefined)[] = []
  model.projectManifest = async () => { repairs.push(undefined); return Object.keys(files).map(path => ({ path, purpose: path })) }
  model.projectFile = async ({ file, repair }) => ({
    done: true, code: repair ? 'export default () => "Cafetería"' : files[file.path as keyof typeof files],
  })
  model.projectRepair = async ({ diagnostic }) => {
    repairs.push(diagnostic)
    return { cause: 'integration', instruction: 'Renderizar el título', paths: ['src/App.jsx'] }
  }
  model.projectRelease = async () => ({ private: true })
  model.projectChecks = async () => [{ kind: 'text', name: 'Cafetería' }]
  model.verify = async () => { throw Error('La misión de proyecto se confirma con evidencias, no con texto del modelo.') }
  const describe = model.run
  const deliveryText = 'He preparado una web para tu cafetería. Ábrela desde la tarjeta para ver la portada.'
  model.run = async (goal, step, inputs, progress, context) => {
    if (step.id !== 'project-delivery') return describe(goal, step, inputs, progress, context)
    assert.deepEqual(inputs.map(input => JSON.parse(input)), [{ 'src/App.jsx': 'export default () => "Cafetería"' }])
    return deliveryText
  }
  const workspace = new ProjectWorkspace({ available: true, run: async () => ({
    ok: true, logs: '1 prueba', html: '<html>Cafetería ' + repairs.length + '</html>',
  }) }, objects)
  const inspected: string[] = []
  const delivery = new ProjectDelivery(workspace, { inspectProject: async html => {
    inspected.push(html)
    return inspected.length === 1 ? { ok: false, errors: 1, passed: 0, denied: 0 } :
      { ok: true, errors: 0, passed: 1, denied: 0, jpeg: '/9j/' }
  } }, objects, 'nexo-artifacts-test')
  const engine = new Engine(store, model, clock, undefined, workspace, delivery, undefined, undefined, undefined, 'a'.repeat(32))
  const { id } = await engine.create('project-delivery', { goal: 'Crea la web y despliégala en privado', project: 'web' })
  for (let i = 0; i < 4; i++) await engine.work(id)
  const repairing = (await store.read(id))!
  assert.equal(repairing.steps.build.state, 'queued')
  assert.doesNotMatch(JSON.stringify(summary(repairing)), /Chromium|0\/1 comprobaciones|solicitudes bloqueadas|Primera comprobación fallida/)
  advance(5000)
  for (let i = 0; i < 3; i++) await engine.work(id)
  const waiting = (await store.read(id))!
  assert.equal(waiting.state, 'waiting')
  assert.equal(waiting.projectRelease, undefined)
  assert.equal(waiting.decisions[0].projectSha256, waiting.projectPreview?.sha256)
  assert.match(repairs[1]!, /0\/1 comprobaciones/)
  assert.match(repairs[1]!, /Primera comprobación fallida: \{"index":1,"kind":"text","name":"Cafetería"\}/)
  assert.equal(waiting.steps['project-delivery'].state, 'queued')
  await engine.resolve(id, 'private-release', waiting.decisions[0].version, 'approve')
  await engine.work(id)
  await engine.work(id)
  await engine.work(id)
  const complete = (await store.read(id))!
  assert.equal(complete.state, 'completed')
  assert.equal(complete.projectRelease?.active, 1)
  assert.equal(complete.result, deliveryText)
  assert.equal(complete.chat.at(-1)?.text, deliveryText)
  for (const id of ['build', 'preview', 'private-release']) assert.equal(complete.steps[id].output, undefined)
  assert.equal(complete.events.find(event => event.type === 'project.release')?.approvedBy, 'test-user')
  assert.equal(inspected.length, 4)
  assert.equal(inspected[2], inspected[3])
  assert.equal(await delivery.releasedHtml(complete), inspected[3])
})

test('la vista rechaza el desbordamiento móvil y envía el ancho y el exceso a la reparación', async () => {
  const workspace = { read: async () => ({ html: '<html></html>', files: {}, logs: '' }) }
  const browser = { inspectProject: async () => ({ ok: false, errors: 0, passed: 1, denied: 0, mobileOverflow: 40 }) }
  const storage = {
    async put() { assert.fail('Una vista que desborda no debe publicarse.') },
    async read() { assert.fail('No se necesita una captura.') },
  }
  const { store, model, clock } = fixture()
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('mobile-preview-check', { goal: 'Crea una miniapp de hipotecas' })
  const mission = (await store.read(id))!
  mission.projectBuild = { digest: 'a'.repeat(64), at: clock() }
  model.projectChecks = async () => [{ kind: 'text', name: 'Cuota' }]
  const delivery = new ProjectDelivery(workspace, browser, storage, 'nexo-artifacts-test')
  await assert.rejects(delivery.check(mission, model), {
    diagnostic: 'La prueba de navegador detectó un desbordamiento horizontal de 40 px a 320 px de ancho. Ajusta el diseño al ancho disponible sin ocultar contenido.',
  })
  assert.equal(mission.projectPreview, undefined)
})

test('un repaso para viajar se planifica como web y no acepta un cuestionario estático', async () => {
  const { store, model, clock } = fixture()
  const browser = { async inspectProject() { return { ok: true, passed: 4, errors: 0, denied: 0, jpeg: '/9j/' } } }
  const storage = { async put() { return '1' }, async read() { return '/9j/' } }
  const workspace = new ProjectWorkspace({ available: true, run: async () => assert.fail('No se necesita compilar el fixture.') }, storage)
  workspace.read = async () => ({ html: '<html></html>', files: {}, logs: '' })
  const delivery = new ProjectDelivery(workspace, browser, storage, 'nexo-artifacts-test')
  const engine = new Engine(store, model, clock, undefined, workspace, delivery)
  const { id } = await engine.create('repaso-interactivo', { goal: 'Prepárame un repaso de portugués para el viaje' })
  const mission = (await store.read(id))!
  assert.equal(mission.project, 'web')
  mission.projectBuild = { digest: 'a'.repeat(64), at: clock() }
  model.projectChecks = async goal => {
    assert.match(goal, /elegir respuesta y corregir/)
    return [{ kind: 'text', name: 'Puntuación: 1 de 1' }]
  }
  await assert.rejects(delivery.check(mission, model), /puede responder y obtener la corrección/)
  model.projectChecks = async () => [{ kind: 'text', name: 'Repaso' }, { kind: 'button', name: 'Obrigado' },
    { kind: 'button', name: 'Corregir' }, { kind: 'new-text', name: 'Puntuación: 1 de 1' }]
  await delivery.check(mission, model)
  assert.equal(mission.projectPreview?.passed, 4)
})

test('muestra el borrador, espera una decisión real y solo redacta la versión final si se aprueba', async () => {
  const { store, model, clock } = fixture()
  const goal = 'Prepara un informe privado sobre las ventajas del teletrabajo. Muéstrame el borrador y pide mi aprobación antes de preparar la versión final. No publiques, envíes ni compartas nada'
  const draft = '## Ventajas del teletrabajo\n\nLa flexibilidad reduce los desplazamientos.'
  const final = '## Informe final: ventajas del teletrabajo\n\nLa flexibilidad reduce los desplazamientos y facilita la organización personal.'
  let finalRuns = 0
  model.plan = async () => [node('borrador-sin-decision')]
  model.run = async (goal, step, inputs) => {
    if (step.id === 'approval-draft') return draft
    assert.equal(step.id, 'approved-final')
    assert.match(goal, /ya aprobó el borrador/)
    assert.ok(inputs.includes(draft))
    finalRuns++
    return final
  }
  model.verify = async (goal, result) => {
    assert.match(goal, /Acepta solo una versión final/)
    assert.equal(result, final)
    return { ok: true, reason: 'Informe final entregado' }
  }
  const engine = new Engine(store, model, clock)
  for (const choice of ['reject', 'approve'] as const) {
    const { id } = await engine.create('aprobacion-borrador-' + choice, { goal })
    for (let i = 0; i < 5; i++) await engine.work(id)
    const waiting = (await store.read(id))!
    assert.equal(waiting.state, 'waiting')
    assert.equal(waiting.result, undefined)
    assert.equal(waiting.decisions.length, 1)
    assert.equal(waiting.events.filter(event => event.type === 'decision.requested').length, 1)
    const [decision] = waiting.decisions
    assert.equal(decision.choice, undefined)
    assert.equal(waiting.chat[decision.chatIndex! - 1].text, '### Borrador para tu revisión\n\n' + draft)
    assert.equal(finalRuns, 0)
    await engine.resolve(id, decision.stepId, decision.version, choice)
    for (let i = 0; i < 5; i++) await engine.work(id)
    const resolved = (await store.read(id))!
    assert.equal(resolved.state, choice === 'approve' ? 'completed' : 'failed')
    assert.equal(resolved.result, choice === 'approve' ? final : undefined)
    assert.equal(resolved.chat.filter(message => message.text.includes('Borrador para tu revisión')).length, 1)
    assert.equal(finalRuns, choice === 'approve' ? 1 : 0)
  }
})

test('los fallos de tests no consumen el presupuesto genérico y se difieren al agotar el de reparación', async () => {
  const { store, model, clock, advance } = fixture()
  const workspace = new ProjectWorkspace({ available: true, run: async () => ({ ok: false, logs: 'not ok 1 - validarEmail' }) },
    { put: async () => '1', read: async () => '' })
  workspace.build = async mission => {
    if (mission.projectRepairState) mission.projectRepairState.attempts++
    mission.projectRepair = 'not ok 1 - validarEmail'
    throw new ProjectRepairPending('Falló validarEmail.')
  }
  const engine = new Engine(store, model, clock, undefined, workspace)
  const { id } = await engine.create('prueba-presupuesto', { goal: 'Crea una web de cafetería', project: 'web' })
  for (let i = 0; i < 10; i++) { await engine.work(id); advance(20_000) }
  const active = (await store.read(id))!
  assert.equal(active.state, 'running')
  assert.equal(active.block, undefined)
  assert.ok(active.projectRepairState!.attempts > 6)
  advance(35 * 60_000)
  await engine.work(id)
  const stopped = (await store.read(id))!
  assert.equal(stopped.state, 'running')
  assert.equal(stopped.block, undefined)
  assert.equal(stopped.nextRunAt, clock() + 120_000)
  assert.equal(stopped.projectRepair, 'not ok 1 - validarEmail')
})

test('el selector opcional solo sustituye el modelo del paso de código', async () => {
  const { store, model, clock } = fixture()
  const code = { ...model }
  const workspace = new ProjectWorkspace({ available: true, run: async () => ({ ok: false, logs: '' }) },
    { put: async () => '1', read: async () => '' })
  const roles: string[] = []
  model.run = async (_, step) => {
    if (step.id === 'project-delivery') {
      roles.push('entrega')
      return 'Abre tu web desde la tarjeta.'
    }
    roles.push('diseño')
    return 'Diseño'
  }
  model.verify = async () => { roles.push('verificación'); return { ok: true, reason: 'Cumple' } }
  workspace.build = async (_mission, selected) => {
    assert.equal(selected, code)
    roles.push('código')
  }
  workspace.read = async () => ({ files: {}, html: '<html></html>', logs: 'Compilación verificada' })
  const engine = new Engine(store, model, clock, undefined, workspace, undefined, () => ({ model: code, provider: 'claude' }))
  const { id } = await engine.create('seleccion-por-paso', { goal: 'Crea una web', project: 'web' })
  for (let i = 0; i < 5; i++) await engine.work(id)
  assert.deepEqual(roles, ['diseño', 'código', 'entrega', 'verificación'])
  assert.equal((await store.read(id))?.state, 'completed')
})

test('recupera un lease vencido sin repetir un paso ya confirmado', async () => {
  const { store, model, clock, advance } = fixture()
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('unique-mission-id', { goal: 'Resumen' })
  await engine.tick()
  await engine.tick()
  await store.change(id, mission => {
    mission!.lease = { id: 'crashed', until: clock() + 120_000 }
    mission!.nextRunAt = mission!.lease.until
    return { value: undefined, mission }
  })
  const runs: string[] = []
  model.run = async (_, step) => { runs.push(step.id); return 'Listo' }
  await engine.tick()
  assert.deepEqual(runs, [])
  advance(120_000)
  await new Engine(store, model, clock).tick()
  assert.deepEqual(runs, ['final'])
})

test('replantea receta, espera aprobación, valida la versión y resuelve una sola vez', async () => {
  const { store, model, clock } = fixture()
  const engine = new Engine(store, model, clock)
  model.run = async (_, step, context) => {
    if (step.id === 'final') assert.ok(context.includes('Resultado Paso extra'), 'el resultado imprevisto forma parte del contexto final')
    return 'Resultado ' + step.title
  }
  const request = { goal: 'Resumen', recipe: 'review-brief', params: { topic: 'operación' } }
  const { id } = await engine.create('unique-mission-id', request)
  assert.equal((await engine.create('unique-mission-id', request)).id, id)
  await assert.rejects(engine.create('unique-mission-id', { goal: 'otro' }), { status: 409 })
  for (let i = 0; i < 4; i++) await engine.tick()
  const waiting = (await store.read(id))!
  assert.equal(waiting.state, 'waiting')
  assert.equal(waiting.plan[1].reason, 'Falta verificar alcance')
  const extra = waiting.plan[1].nodes.find(step => step.title === 'Paso extra')!
  assert.match(extra.id, /^step-/)
  assert.deepEqual(waiting.plan[1].nodes.find(step => step.id === 'approval')?.dependsOn, ['inspect', extra.id])
  await assert.rejects(engine.resolve(id, 'approval', 1, 'approve'), { status: 409 })
  await engine.resolve(id, 'approval', 2, 'approve')
  await assert.rejects(engine.resolve(id, 'approval', 2, 'approve'), { status: 409 })
  await engine.tick()
  await engine.tick()
  await engine.tick()
  assert.equal((await store.read(id))?.state, 'completed')
  assert.deepEqual((await engine.chat(id, '¿Resultado?')).chat.at(-1), { role: 'assistant', text: 'Respuesta contextual' })
})

test('bloquea todos los riesgos declarados y no ejecuta pasos dependientes tras rechazar', async () => {
  const { store, model, clock } = fixture()
  model.plan = async () => [{ ...node('sensitive'), risks: ['cost', 'publication', 'personal_data', 'irreversible'] }, node('later', ['sensitive'])]
  model.run = async () => assert.fail('No ejecutar sin aprobación')
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('unique-mission-id', { goal: 'Resumen' })
  await engine.tick()
  await engine.tick()
  assert.equal((await store.read(id))?.state, 'waiting')
  await engine.resolve(id, 'sensitive', 1, 'reject')
  assert.equal((await store.read(id))?.steps.later.state, 'failed')
})

test('rechaza ciclos, dependencias inexistentes y herramientas no registradas', () => {
  assert.throws(() => checkedPlan([node('one', ['two']), node('two', ['one'])]))
  assert.throws(() => checkedPlan([node('one', ['missing'])]))
  assert.throws(() => checkedPlan([{ ...node('one'), tool: 'shell' }]))
})

test('Claude conserva el contexto íntegro, replantea y conserva los pasos terminados al reanudar', async () => {
  const { store, model, clock, advance } = fixture()
  const inputsSeen: number[] = []
  let available = false
  model.run = async (_, step, inputs) => {
    if (step.id !== 'final') return 'x'.repeat(1600)
    inputsSeen.push(inputs[0].length)
    if (!available) throw new Problem(504, 'detalle del proveedor que no debe persistirse')
    return 'Comparativa terminada'
  }
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('claude-retry-test', { goal: 'Comparativa', execution: { provider: 'claude' } })
  await engine.tick()
  await engine.tick()
  await engine.tick()
  assert.equal((await store.read(id))?.steps.final.state, 'queued')
  await engine.tick()
  assert.deepEqual(inputsSeen, [1600])
  advance(5000)
  await engine.tick()
  const replanned = (await store.read(id))!
  assert.equal(replanned.plan.length, 2)
  assert.equal(replanned.state, 'running')
  assert.equal(replanned.steps.final.error, 'Claude superó el tiempo de respuesta.')
  assert.equal(replanned.steps.one.state, 'done')
  const retryEvent = replanned.events.find(event => event.type === 'step.retrying')
  assert.match(retryEvent?.detail ?? '', /error_class=Problem/)
  assert.match(retryEvent?.detail ?? '', /error_message=Claude superó el tiempo de respuesta\./)
  assert.doesNotMatch(retryEvent?.detail ?? '', /detalle del proveedor que no debe persistirse/)
  assert.deepEqual(inputsSeen, [1600, 1600])
  for (let i = 0; i < 5; i++) { advance(120_000); await engine.tick() }
  const blocked = (await store.read(id))!
  assert.equal(blocked.state, 'waiting')
  assert.equal(blocked.block?.kind, 'recovery')
  assert.equal(blocked.nextRunAt, null)
  available = true
  assert.equal((await engine.retry(id)).state, 'running')
  await engine.tick()
  await engine.tick()
  assert.equal((await store.read(id))?.state, 'completed')
  await assert.rejects(() => engine.retry(id), { status: 409 })
})

test('un error transitorio se recupera sin cambiar el plan ni pedir intervención', async () => {
  const { store, model, clock, advance } = fixture()
  let calls = 0
  model.plan = async () => [node('only')]
  model.run = async () => { if (++calls === 1) throw new Problem(504, 'timeout'); return 'Listo' }
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('claude-transient-test', { goal: 'Comparativa', execution: { provider: 'claude' } })
  await engine.tick()
  await engine.tick()
  advance(5000)
  await engine.tick()
  await engine.tick()
  assert.equal((await store.read(id))?.state, 'completed')
  assert.equal((await store.read(id))?.plan.length, 1)
})

test('Claude sin cuota pausa la misión y permite reanudar tras recuperar el acceso', async () => {
  const { store, model, clock } = fixture()
  const plan = model.plan
  model.plan = async () => { throw new Problem(429, 'detalle privado') }
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('claude-quota-test', { goal: 'Comparativa', execution: { provider: 'claude' } })
  await engine.tick()
  const paused = (await store.read(id))!
  assert.equal(paused.state, 'waiting')
  assert.deepEqual(paused.block, { kind: 'quota', message: 'Cuota Claude agotada.' })
  assert.equal(paused.nextRunAt, null)
  model.plan = plan
  await engine.retry(id)
  await engine.tick()
  assert.equal((await store.read(id))?.plan.length, 1)
})

test('descarta una tabla truncada y corrige el resultado si la verificación lo rechaza', async () => {
  const { store, model, clock, advance } = fixture()
  let attempts = 0
  model.plan = async () => [node('table')]
  model.run = async (_, step, inputs) => {
    if (step.id !== 'table') {
      assert.deepEqual(inputs, ['Tabla completa sin recomendación'])
      return 'Tabla completa y recomiendo la opción A'
    }
    return completeVertexText(++attempts === 1
      ? { finishReason: 'MAX_TOKENS', content: { parts: [{ text: '| Característica | AutoGen' }] } }
      : { finishReason: 'STOP', content: { parts: [{ text: 'Tabla completa sin recomendación' }] } })
  }
  model.verify = async (_, result) => ({ ok: result.includes('recomiendo'), reason: 'Debe incluir la recomendación' })
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('complete-output-test', { goal: 'Tabla y recomendación' })
  await engine.tick()
  await engine.tick()
  assert.equal((await store.read(id))?.steps.table.output, undefined)
  advance(5000)
  await engine.tick()
  assert.equal((await store.read(id))?.state, 'running')
  await engine.tick()
  assert.equal((await store.read(id))?.plan.length, 2)
  await engine.tick()
  await engine.tick()
  const mission = (await store.read(id))!
  assert.equal(mission.state, 'completed')
  assert.equal(mission.events.at(-2)?.type, 'mission.verified')
  assert.match(mission.chat.at(-1)!.text, /recomiendo/)
})

test('difiere en backend una entrega que no cumple el mínimo aunque se agoten las correcciones', async () => {
  const { store, model, clock } = fixture()
  model.plan = async () => [node('informe')]
  model.verify = async () => ({ ok: false, reason: 'Falta el archivo solicitado.' })
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('reject-incomplete', { goal: 'Entrega el archivo solicitado' })
  for (let i = 0; i < 20; i++) await engine.work(id)
  const mission = (await store.read(id))!
  assert.equal(mission.state, 'running')
  assert.equal(mission.block, undefined)
  assert.equal(mission.nextRunAt, clock() + 120_000)
  assert(!mission.events.some(event => ['mission.verified', 'mission.completed'].includes(event.type)))
})

test('entrega la revisión conservada que cumple el mínimo si las correcciones empeoraron el resultado', async () => {
  const { store, model, clock } = fixture()
  const usable = 'Guía en tres pasos: prepara el material, monta el estante y comprueba la estabilidad.'
  model.plan = async () => [node('guia')]
  model.run = async (_, step) => step.id === 'guia' ? usable : 'Prepararé una guía más detallada.'
  model.verify = async (goal, result) => ({
    ok: goal.includes('Verifica la entrega mínima') && result === usable, reason: 'Faltan detalles.',
  })
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('preserve-minimum', { goal: 'Prepara una guía breve para montar un estante' })
  for (let i = 0; i < 12; i++) await engine.work(id)
  const mission = (await store.read(id))!
  assert.equal(mission.state, 'completed')
  assert.equal(mission.result, usable)
  assert.equal(mission.chat.at(-1)?.text, usable)
  assert.equal(mission.nextRunAt, null)
  assert.equal(mission.events.at(-2)?.type, 'mission.verified')
})

test('pide los precios privados una sola vez y reanuda el mismo encargo cuando se aportan', async () => {
  const { store, model, clock } = fixture()
  let plans = 0
  model.plan = async () => { plans++; return [node('comparar')] }
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('missing-private-prices', { goal: 'Compara mis precios con los de 5 estudios de Madrid. Pídeme aquí mis precios si faltan.' })
  await engine.work(id)
  assert.equal(plans, 0)
  assert.match((await store.read(id))!.chat.at(-1)!.text, /indicarme tus precios/)
  assert.equal((await store.read(id))!.state, 'waiting')
  await engine.chat(id, 'Web básica: 950 €.')
  await engine.work(id)
  assert.equal(plans, 1)
  assert.equal((await store.read(id))!.chat.filter(message => /indicarme tus precios/.test(message.text)).length, 1)
})

test('un guion no completa una misión legacy que pide entregar un vídeo reproducible', async () => {
  const { store, model, clock, advance } = fixture()
  model.plan = async () => [node('guion')]
  model.run = async () => 'Este es el guion de un vídeo de 30 segundos.'
  model.verify = async () => ({ ok: true })
  const engine = new Engine(store, model, clock)
  const { id } = await engine.create('verify-video-delivery', { goal: 'Hazme un vídeo de 30 s con fotos del viaje',
    attachments: [{ name: 'foto.png', data: 'aW1n' }] })
  for (let i = 0; i < 5; i++) { await engine.work(id); advance(30_000) }
  const mission = (await store.read(id))!
  assert.equal(mission.block?.message, 'No pude entregar el vídeo reproducible solicitado.')
  assert(!mission.events.some(event => event.type === 'mission.completed'))
})

test('una lista de correos empresariales públicos no espera permiso para buscar', async () => {
  const { store, model, clock } = fixture()
  model.plan = async () => assert.fail('No debe delegar el plan de búsqueda pública')
  const queries: string[] = []
  model.run = async () => assert.fail('No debe reescribir los contactos comprobados')
  model.verify = async () => assert.fail('No debe rechazar la entrega parcial por su recuento')
  const engine = new Engine(store, model, clock, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
    async search(query) {
      queries.push(query)
      const row = 'Ejemplo Público | info@ejemplo.test'
      const missing = 'Sin coincidencia | falta@ejemplo.test'
      const badStatus = 'Sin HTTP válido | mala@ejemplo.test'
      const obfuscated = 'Ejemplo Cloudflare | hola@cloudflare.test'
      const script = 'Solo metadatos | metadatos@ejemplo.test'
      const hidden = 'Solo oculto | oculto@ejemplo.test'
      const pending = 'Página intermedia | intermedio@ejemplo.test'
      return {
        summary: [row, 'Otra tienda | info@ejemplo.test', 'Sin comprobar | dudoso@ejemplo.test', missing, badStatus, obfuscated, script, hidden, pending].join('\n'),
        sources: [{ title: 'Contacto', url: 'https://ejemplo.test/', citedText: [row, 'Otra tienda | info@ejemplo.test'] },
          { title: 'Sin coincidencia', url: 'https://ejemplo.test/ausente', citedText: [missing] },
          { title: 'Sin HTTP válido', url: 'https://ejemplo.test/error', citedText: [badStatus] },
          { title: 'Cloudflare', url: 'https://cloudflare.test/', citedText: [obfuscated] },
          { title: 'Metadatos', url: 'https://ejemplo.test/metadatos', citedText: [script] },
          { title: 'Oculto', url: 'https://ejemplo.test/oculto', citedText: [hidden] },
          { title: 'Intermedio', url: 'https://ejemplo.test/intermedio', citedText: [pending] }],
        queries: [query], searchedAt: '2026-01-01',
      }
    },
  }, undefined, undefined, undefined, async url => {
    if (url.endsWith('/ausente')) return { url, status: 200, body: 'prefalta@ejemplo.test' }
    if (url.endsWith('/error')) return { url, status: 404, body: 'mala@ejemplo.test' }
    if (url.endsWith('/metadatos')) return { url, status: 200,
      body: '<script type="application/ld+json">{"email":"metadatos@ejemplo.test"}</script><a data-other="mailto:metadatos@ejemplo.test">Web</a>' }
    if (url.endsWith('/oculto')) return { url, status: 200, body: '<p hidden><a href="mailto:oculto@ejemplo.test">oculto@ejemplo.test</a></p>' }
    if (url.endsWith('/intermedio')) return { url, status: 202, body: 'intermedio@ejemplo.test' }
    if (url.includes('cloudflare.test')) {
      const encoded = Buffer.concat([Buffer.of(0x42), Buffer.from('hola@cloudflare.test').map(byte => byte ^ 0x42)]).toString('hex')
      return { url, status: 200, body: '<a data-cfemail="' + encoded + '">correo</a>' }
    }
    return { url, status: 200, body: '<a href="mailto:info@ejemplo.test">Contacto</a>' }
  })
  const { id } = await engine.create('public-businesses', { goal: 'Hazme una lista de tiendas con correos empresariales publicados. No contactes con nadie.' })
  for (let i = 0; i < 8; i++) await engine.work(id)
  const mission = (await store.read(id))!
  assert.equal(mission.state, 'completed')
  assert.deepEqual(mission.decisions, [])
  assert.equal(new Set(queries).size, 18)
  assert.equal(mission.events.filter(event => event.type === 'web.searched').length, 1)
  assert.match(mission.result!, /\*\*2 de 30\*\*/)
  assert.match(mission.result!, /info@ejemplo\.test.*https:\/\/ejemplo\.test/)
  assert.match(mission.result!, /hola@cloudflare\.test.*https:\/\/cloudflare\.test/)
  assert.match(mission.result!, /info@ejemplo\.test.*HTTP 200 · Coincidencia literal/)
  assert.match(mission.result!, /hola@cloudflare\.test.*HTTP 200 · Coincidencia Cloudflare/)
  assert.match(mission.result!, /dentro del presupuesto de búsqueda/)
  assert.doesNotMatch(mission.result!, /dudoso|Otra tienda|falta@|mala@/)
  assert.doesNotMatch(mission.result!, /metadatos@|oculto@|intermedio@/)
})

test('el directorio se entrega al reunir los contactos solicitados sin ejecutar más rondas', async () => {
  const { store, model, clock } = fixture()
  let searches = 0
  const engine = new Engine(store, model, clock, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, {
    async search(query) {
      const row = 'Ejemplo Público | info@ejemplo.test'
      searches++
      return { summary: row, sources: [{ title: 'Contacto', url: 'https://ejemplo.test/', citedText: [row] }],
        queries: [query], searchedAt: '2026-01-01' }
    },
  }, undefined, undefined, undefined, async url => ({ url, status: 200, body: 'info@ejemplo.test' }))
  const { id } = await engine.create('public-one', { goal: 'Hazme una lista de 1 comercio con correo empresarial publicado. No contactes a nadie. Sin contactar.' })
  for (let i = 0; i < 5; i++) await engine.work(id)
  const mission = (await store.read(id))!
  assert.equal(mission.state, 'completed')
  assert.equal(searches, 3)
  assert.match(mission.result!, /\*\*1 de 1\*\*/)
})

test('compone el cartel en PNG y conserva la fecha y el lugar del encargo', async () => {
  const { store, model, clock } = fixture()
  model.plan = async () => assert.fail('No debe delegar el plan del cartel')
  model.prompt = async () => JSON.stringify({
    title: 'Mercadillo de Navidad', date: '19 de diciembre a las 16:00', place: 'Centro Cultural La Estación',
    proposedDate: false, proposedPlace: false, illustration: 'Puestos de madera iluminados.',
  })
  const base = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=', 'base64')
  const engine = new Engine(store, model, clock, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, { async generate(prompt) {
      assert.match(prompt, /sin letras/i)
      assert.doesNotMatch(prompt, /19 de diciembre|Centro Cultural/)
      return { data: base, mimeType: 'image/png', alt: 'Ilustración' }
    } })
  const { id } = await engine.create('poster', { goal: 'Diseña un cartel para el mercadillo de Navidad el 19 de diciembre a las 16:00 en el Centro Cultural La Estación.' })
  for (let i = 0; i < 5; i++) await engine.work(id)
  const mission = (await store.read(id))!
  assert.equal(mission.state, 'completed')
  assert.match(mission.result!, /\*\*Fecha:\*\* 19 de diciembre a las 16:00/)
  assert.match(mission.result!, /\*\*Lugar:\*\* Centro Cultural La Estación/)
  assert.equal(mission.images![0].mimeType, 'image/png')
  const { data } = await engine.readImage(id, mission.images![0].sha256)
  assert.equal(data.readUInt32BE(16), 1000)
  assert.ok(data.readUInt32BE(20) > 700)
})

test('genera y guarda el MP4 con las fotos que llegan en el seguimiento', async () => {
  const { store, model, clock } = fixture()
  const file = { name: 'foto.png', data: 'aW1n' }
  const mp4 = Buffer.from('....ftyp........moov........mdat........')
  const engine = new Engine(store, model, clock, undefined, undefined, undefined, undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, undefined, undefined, { async generate(_, photos) {
      assert.deepEqual(photos, [{ mimeType: 'image/png', data: file.data }])
      return mp4
    } })
  const { id } = await engine.create('deliver-video', { goal: 'Hazme un vídeo de 30 s con fotos del viaje' })
  assert.equal((await store.read(id))!.state, 'waiting')
  await engine.chat(id, 'Adjunto la foto.', [file])
  for (let i = 0; i < 5; i++) await engine.work(id)
  const mission = (await store.read(id))!
  assert.equal(mission.state, 'completed')
  assert.equal(mission.video?.mimeType, 'video/mp4')
  assert.deepEqual(await engine.readVideo(id, mission.video.sha256), mp4)
  assert.match(mission.result!, /\/videos\/[a-f0-9]{64}/)
})

test('acepta y conecta los identificadores descriptivos que devuelve Vertex', () => {
  const key = 'analizar-criterios-priorizacion'
  assert.equal(checkedPlan([node(key), node('final', [key])])[1].dependsOn[0], key)
})

test('normaliza identificadores del modelo sin perder dependencias ni aceptar referencias inexistentes', () => {
  const key = 'Analizar criterios'
  const plan = checkedPlan(normalizeModelPlan([node(key), node('model-step-1', [key])]))
  assert.equal(plan[1].dependsOn[0], plan[0].id)
  assert.notEqual(plan[0].id, plan[1].id)
  assert.throws(() => checkedPlan(normalizeModelPlan([node(key, ['inexistente']), node('final')])))
})

test('acepta la web local detrás del proxy Cloud Run y rechaza peticiones de otro origen', () => {
  const host = 'nexo.example.run'
  assert.equal(allowedOrigin('https://' + host, host, 'same-origin'), true)
  assert.equal(allowedOrigin('http://localhost:8080', host, 'same-origin'), true)
  assert.equal(allowedOrigin('http://localhost:8080', host, 'cross-site'), false)
  assert.equal(allowedOrigin('https://otro.example', host, 'same-origin'), false)
})

test('conserva el modelo elegido durante los pasos y las respuestas de una misión', async () => {
  const { store, model, clock, advance } = fixture()
  const calls: string[] = []
  const selected: Model = {
    async plan(goal) { calls.push('plan'); return model.plan(goal) },
    async run(goal, task, inputs, progress) { calls.push('run'); return model.run(goal, task, inputs, progress) },
    async expand(goal, task, inputs) { calls.push('expand'); return model.expand(goal, task, inputs) },
    async reply(goal, question, context) { calls.push('reply'); return model.reply(goal, question, context) },
    async verify(goal, result) { calls.push('verify'); return model.verify(goal, result) },
  }
  const engine = new Engine(store, mission => {
    assert.equal(mission.model, 'gemini-2.5-pro')
    return selected
  }, clock)
  const { id } = await engine.create('chosen-model-mission', { goal: 'Resumen', model: 'gemini-2.5-pro' })
  assert.equal((await store.read(id))?.model, 'gemini-2.5-pro')
  for (let attempt = 0; attempt < 10 && (await store.read(id))?.state !== 'completed'; attempt++) {
    await engine.work(id)
    advance(5_000)
  }
  assert.equal((await store.read(id))?.state, 'completed')
  await engine.chat(id, 'Añade una nota')
  assert.ok(calls.includes('plan'))
  assert.ok(calls.includes('run'))
  assert.ok(calls.includes('verify'))
  assert.ok(calls.includes('reply'))
  await assert.rejects(engine.create('chosen-model-mission', { goal: 'Resumen', model: 'gemini-2.5-flash' }), { status: 409 })
})

test('el navegador fuera de la lista permitida bloquea la misión con un motivo claro', async () => {
  const { store, model, clock } = fixture()
  const engine = new Engine(store, model, clock, async () => { throw new Problem(403, 'El operador no completó la acción.') })
  const { id } = await engine.create('browser-denied-test', { goal: 'Resume la portada', browserUrl: 'https://www.movistar.es/' })
  await engine.tick()
  const blocked = (await store.read(id))!
  assert.equal(blocked.state, 'waiting')
  assert.equal(blocked.block?.kind, 'access')
  assert.match(blocked.block!.message, /lista de sitios autorizados/)
  assert.equal(blocked.steps.browser?.error, blocked.block!.message)
  assert.equal(blocked.nextRunAt, null)
})

test('la verificación de una misión de navegador recibe la salida del navegador como evidencia', async () => {
  const { store, model, clock } = fixture()
  const goals: string[] = []
  const verify = model.verify.bind(model)
  model.verify = async (goal, result, context) => { goals.push(goal); return verify(goal, result, context) }
  const engine = new Engine(store, model, clock, async () => 'Example Domain. Enlace «Learn more» → https://www.iana.org/domains/example')
  const { id } = await engine.create('browser-evidence-test', { goal: 'Resume la página', browserUrl: 'https://example.com/' })
  for (let i = 0; i < 4 && (await store.read(id))?.state !== 'completed'; i++) await engine.tick()
  assert.equal((await store.read(id))?.state, 'completed')
  assert.match(goals.at(-1)!, /navegador real sobre https:\/\/example\.com\//)
})
