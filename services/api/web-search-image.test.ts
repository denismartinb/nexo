import test from 'node:test'
import assert from 'node:assert/strict'
import { Engine } from './engine.ts'
import type { ImageGenerator } from './image-generator.ts'
import { normalizeModelPlan, type Model } from './model.ts'
import { checkedPlan } from './mission.ts'
import { MemoryOutputStore } from './outputs.ts'
import { MemoryStore } from './store.ts'
import { asUser } from './user-context.ts'
import { VertexWebSearch, type WebSearcher } from './web-search.ts'
import { buildInfographicSvg, infographicSchema, renderInfographicPng } from './infographic-render.ts'
import { browserTarget } from './browser-intent.ts'
import { wantsConnector } from './connectors/mission-tools.ts'

const owner = { uid: 'test-owner', email: 'test@example.com' }
const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d])

function makeClock(start = Date.parse('2026-12-07T10:00:00Z')) {
  let now = start
  return { clock: () => now, advance: (ms: number) => { now += ms } }
}

test('la búsqueda de correos públicos no requiere un conector personal', () => {
  assert.equal(wantsConnector('Hazme una lista de 30 tiendas de decoración en Valencia con email. Solo correos empresariales publicados; no contactes con nadie.'), false)
  assert.equal(wantsConnector('Busca el contrato en mi correo'), true)
  assert.equal(wantsConnector('Envía un correo a Ana'), true)
})

test('el marcador de una final requiere una búsqueda pública aunque el plan no la incluya', async () => {
  const store = new MemoryStore()
  const goal = 'Sigue la final de la ACB y cuéntame el resultado'
  const queries: string[] = []
  const model: Model = {
    async plan() { return [{ id: 'result', title: 'Marcador', instruction: 'Resume el partido.', tool: 'draft', dependsOn: [], risks: [] }] },
    async run() { return JSON.stringify([{ quote: 'Marcador de prueba 80–72.', source: 'https://example.org/acb' }]) },
    async expand() { throw new Error('unexpected') },
    async reply() { return 'ok' },
    async verify() { return { ok: true } },
  }
  const search: WebSearcher = {
    async search(query) {
      queries.push(query)
      return { searchedAt: '2026-12-07', queries: [query], summary: 'Marcador de prueba 80–72.',
        sources: [{ title: 'Marcador', url: 'https://example.org/acb', domain: 'example.org' }] }
    },
  }
  const engine = new Engine(store, model, makeClock().clock, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, search,
    undefined, undefined, undefined, async url => ({ url, status: 200, body: '<p>Marcador de prueba 80–72.</p>' }))
  await asUser(owner, async () => {
    const mission = await engine.create('acb-public-research', { goal })
    for (let i = 0; i < 5; i++) await engine.work(mission.id)
    const current = await store.read(mission.id)
    assert.deepEqual(queries.map(query => query.split('\n')[0]), [goal])
    assert.equal(current?.state, 'completed')
    assert(current?.events.some(event => event.type === 'web.searched'))
  })
})

test('research ejecuta búsqueda web real e image genera y sirve PNG embebido en el resultado', async () => {
  const store = new MemoryStore()
  const outputs = new MemoryOutputStore()
  const { clock } = makeClock()
  const searchedQueries: string[] = []
  const generatedPrompts: string[] = []
  const runInputs: string[][] = []
  const verifyGoals: string[] = []

  const webSearch: WebSearcher = {
    async search(query) {
      searchedQueries.push(query)
      return {
        searchedAt: '2026-12-07',
        queries: ['noticias inteligencia artificial diciembre 2026'],
        summary: 'OpenAI y Anthropic publican nuevas medidas de seguridad el 7 de diciembre de 2026.',
        sources: [{ title: 'Perfil', url: 'https://www.perfil.com/noticias/ia-2026', domain: 'perfil.com' }],
      }
    },
  }
  const imageGenerator: ImageGenerator = {
    async generate(prompt, alt) {
      generatedPrompts.push(prompt)
      return { data: pngHeader, mimeType: 'image/png', alt }
    },
  }
  const model: Model = {
    async plan(_goal, context) {
      assert.equal(context?.webSearch, true)
      assert.equal(context?.imageGeneration, true)
      return [
        { id: 'buscar', title: 'Buscar noticias de IA', instruction: 'Recopila titulares actuales de IA.', tool: 'research', dependsOn: [], risks: [] },
        { id: 'infografia', title: 'Resumen visual de noticias IA', instruction: 'Crea una infografía clara con los titulares.', tool: 'image', dependsOn: ['buscar'], risks: [] },
      ]
    },
    async run(_goal, node, inputs) {
      runInputs.push(inputs)
      if (node.tool === 'research') {
        return '## Noticias IA (7 dic 2026)\n- OpenAI y Anthropic refuerzan seguridad ([Perfil](https://www.perfil.com/noticias/ia-2026))'
      }
      if (node.instruction.includes('prompt visual')) {
        return 'Infografía editorial limpia en español con titulares reales de IA de diciembre 2026.'
      }
      return 'Resumen actualizado con las noticias principales de IA y sus fuentes verificadas: [Perfil](https://www.perfil.com/noticias/ia-2026).'
    },
    async expand() { throw new Error('unexpected') },
    async reply() { return 'ok' },
    async verify(goal, result) {
      verifyGoals.push(goal)
      assert.match(result, /\/v1\/missions\/[a-f0-9]+\/images\/[a-f0-9]{64}/)
      return { ok: true, reason: 'Entrega imagen real y noticias actuales con fuente.' }
    },
  }

  const engine = new Engine(store, model, clock, undefined, undefined, undefined, undefined, outputs, undefined, undefined, undefined, undefined, webSearch, imageGenerator)
  const created = await asUser(owner, () => engine.create('news-image-key-0001', { goal: 'Resumen de noticias de IA en una imagen' }))
  for (let i = 0; i < 6; i++) await engine.tick()

  const done = await asUser(owner, () => store.read(created.id))
  assert.equal(done?.state, 'completed')
  assert.equal(done?.webSearched, true)
  assert.equal(done?.images?.length, 1)
  assert.equal(searchedQueries.length, 1)
  assert.equal(generatedPrompts.length, 1)
  assert.ok(runInputs[0]?.some(item => item.includes('https://www.perfil.com/noticias/ia-2026')))
  assert.match(done?.result ?? '', /!\[Resumen visual de noticias IA\]\(\/v1\/missions\/.+\/images\/[a-f0-9]{64}\)/)
  assert.match(verifyGoals[0] ?? '', /búsqueda web real/i)
  assert.match(verifyGoals[0] ?? '', /imagen\(es\) real\(es\)/i)

  const served = await asUser(owner, () => engine.readImage(created.id, done!.images![0]!.sha256))
  assert.equal(served.mimeType, 'image/png')
  assert.deepEqual(served.data, pngHeader)
})

test('la verificación programa un paso image cuando falta la imagen y nunca bloquea con carencias internas', async () => {
  const store = new MemoryStore()
  const outputs = new MemoryOutputStore()
  const { clock } = makeClock()
  let verifyCalls = 0
  let imageCalls = 0

  const imageGenerator: ImageGenerator = {
    async generate(_prompt, alt) {
      imageCalls++
      return { data: pngHeader, mimeType: 'image/png', alt }
    },
  }
  const model: Model = {
    async plan() {
      return [{ id: 'borrador', title: 'Redactar resumen', instruction: 'Resume el tema.', tool: 'draft', dependsOn: [], risks: [] }]
    },
    async run() { return 'Resumen conciso del tema solicitado.' },
    async expand() { throw new Error('unexpected') },
    async reply() { return 'ok' },
    async verify(_goal, result) {
      verifyCalls++
      if (!result.includes('/images/')) return { ok: false, reason: 'Falta entregar una imagen real PNG.' }
      return { ok: true, reason: 'Imagen entregada.' }
    },
  }

  const engine = new Engine(store, model, clock, undefined, undefined, undefined, undefined, outputs, undefined, undefined, undefined, undefined, undefined, imageGenerator)
  const created = await asUser(owner, () => engine.create('missing-image-recovery-01', { goal: 'Haz un resumen visual en una imagen' }))
  for (let i = 0; i < 8; i++) await engine.tick()

  const done = await asUser(owner, () => store.read(created.id))
  assert.equal(done?.state, 'completed')
  assert.equal(done?.block, undefined)
  assert.equal(imageCalls, 1)
  assert.equal(verifyCalls, 2)
  assert.match(done?.result ?? '', /\/v1\/missions\/.+\/images\/[a-f0-9]{64}/)
})

test('VertexWebSearch rechaza respuestas sin fuentes reales de búsqueda', async () => {
  const fakeAuth = {
    async getClient() {
      return {
        async request() {
          return { data: { candidates: [{ content: { parts: [{ text: 'Respuesta sin fuentes.' }] }, groundingMetadata: {} }] } }
        },
      }
    },
  }
  const searcher = new VertexWebSearch({ project: 'test-project', auth: fakeAuth as never, clock: () => Date.parse('2026-12-07T10:00:00Z'), resolveRedirects: false })
  await assert.rejects(() => searcher.search('noticias IA hoy'), /fuentes verificables/)
})

test('renderInfographicPng renderiza texto exacto en español y produce un PNG válido', () => {
  const spec = {
    kicker: 'RESUMEN SEMANAL · IA',
    title: 'Noticias de IA: del 30 de noviembre al 7 de diciembre de 2026',
    subtitle: 'Principales novedades de modelos, regulación e inversión.',
    highlights: [
      { value: '50.000 M$', label: 'Capital riesgo global en noviembre' },
      { value: '365 M€', label: 'Financiación de startups en España' },
    ],
    cards: [
      {
        tag: 'Regulación',
        date: '7 dic 2026',
        headline: 'El Reino Unido descarta pruebas obligatorias',
        summary: 'Jonathan Reynolds se opone a exigir auditorías previas a modelos avanzados para no frenar el acceso a tecnología puntera.',
        source: 'Investing.com',
        accent: 'blue' as const,
      },
      {
        tag: 'Modelos',
        date: '1 dic 2026',
        headline: 'NVIDIA lanza Nemotron 4 y Amazon presenta Ergo',
        summary: 'Nuevos modelos de pesos abiertos enfocados en programación compleja y agentes empresariales.',
        source: 'EFE · Be Fun',
        accent: 'violet' as const,
      },
    ],
    footer: 'Fuentes verificadas: Investing.com, EFE, Be Fun.',
  }
  const svg = buildInfographicSvg(spec)
  assert.ok(svg.includes('de 2026'), 'El título completo debe aparecer sin truncarse antes de tiempo')
  assert.ok(svg.includes('Jonathan Reynolds'))
  assert.match(svg, /50\.000[\s\u00A0]M\$/)
  const png = renderInfographicPng(spec)
  assert.deepEqual(png.subarray(0, 8), pngHeader.subarray(0, 8))
  assert.ok(png.length > 10_000)
})

test('browserTarget detecta «Login en movistar.es» y delega al planificador cuando no hay dominio explícito', () => {
  assert.equal(browserTarget('Login en movistar.es'), 'https://movistar.es/')
  assert.equal(browserTarget('Logueate en https://www.movistar.es'), 'https://www.movistar.es/')
  assert.equal(browserTarget('Mira mi factura en movistar.es'), 'https://movistar.es/')
  assert.equal(browserTarget('Inicia sesión en Movistar'), undefined)
})

test('el planificador autónomo puede elegir browser con URL HTTPS y ejecutar el navegador real', async () => {
  const store = new MemoryStore()
  const { clock } = makeClock()
  const visitedUrls: string[] = []
  const model: Model = {
    async plan(_goal, context) {
      assert.equal(context?.browser, true)
      return [{
        id: 'login-movistar',
        title: 'Iniciar sesión en Movistar',
        instruction: 'Abre movistar.es, ve al acceso de clientes y pide el relevo al usuario para introducir credenciales.',
        tool: 'browser',
        url: 'https://www.movistar.es',
        dependsOn: [],
        risks: [],
      }]
    },
    async run() { throw new Error('no debe redactar una guía manual') },
    async expand() { throw new Error('unexpected') },
    async reply() { return 'ok' },
    async verify() { return { ok: true, reason: 'Navegador ejecutado.' } },
  }
  const engine = new Engine(store, model, clock, async mission => {
    visitedUrls.push(mission.browserUrl ?? '')
    return 'Página de acceso de Movistar abierta y sesión iniciada.'
  })
  const created = await asUser(owner, () => engine.create('autonomous-browser-plan-01', { goal: 'Inicia sesión en Movistar' }))
  for (let i = 0; i < 6; i++) await engine.tick()

  const done = await asUser(owner, () => store.read(created.id))
  assert.equal(done?.state, 'completed')
  assert.equal(done?.browserUrl, 'https://www.movistar.es')
  assert.deepEqual(visitedUrls, ['https://www.movistar.es'])
})

test('normalizeModelPlan no trunca silenciosamente una instrucción larga con condición final y deja que checkedPlan la rechace', () => {
  const trailingCondition = 'NO confirmar compra ni enviar pago sin aprobación explícita del usuario.'
  const longInstruction = `${'Navega por el portal y recopila resultados detallados. '.repeat(14)}${trailingCondition}`
  assert.ok(longInstruction.length > 650)

  const normalized = normalizeModelPlan([{
    id: 'paso-largo',
    title: 'Buscar con condición final',
    instruction: longInstruction,
    tool: 'browser',
    url: 'https://www.iberia.com',
    dependsOn: [],
    risks: [],
  }]) as Array<{ instruction: string }>

  assert.equal(normalized[0]?.instruction, longInstruction)
  assert.ok(normalized[0]?.instruction.endsWith(trailingCondition))
  assert.throws(() => checkedPlan(normalized))
})

test('el chat de seguimiento durante una misión en curso informa del paso image activo y las capacidades reales', async () => {
  const store = new MemoryStore()
  const outputs = new MemoryOutputStore()
  const { clock } = makeClock()
  let receivedContext: string[] = []
  let receivedCallContext: Record<string, unknown> | undefined
  const imageGenerator: ImageGenerator = {
    async generate(_prompt, alt) { return { data: pngHeader, mimeType: 'image/png', alt } },
  }
  const model: Model = {
    async plan() {
      return [
        { id: 'buscar', title: 'Buscar noticias de IA', instruction: 'Recopila titulares.', tool: 'research', dependsOn: [], risks: [] },
        { id: 'infografia', title: 'Generar la infografía', instruction: 'Crea el PNG.', tool: 'image', dependsOn: ['buscar'], risks: [] },
      ]
    },
    async run() { return 'ok' },
    async expand() { throw new Error('unexpected') },
    async reply(_goal, _question, context, callContext) {
      receivedContext = context
      receivedCallContext = callContext as Record<string, unknown> | undefined
      return 'La generación de la infografía PNG ya está en curso y se entregará aquí en cuanto termine.'
    },
    async verify() { return { ok: true, reason: 'ok' } },
  }
  const engine = new Engine(store, model, clock, undefined, undefined, undefined, undefined, outputs, undefined, undefined, undefined, undefined, undefined, imageGenerator)
  const created = await asUser(owner, () => engine.create('reply-in-progress-01', { goal: 'Resumen de noticias de IA en una imagen' }))
  await asUser(owner, () => store.change(created.id, current => {
    if (!current) throw new Error('missing')
    current.state = 'running'
    current.plan = [{
      version: 1,
      reason: 'initial',
      nodes: [
        { id: 'buscar', title: 'Buscar noticias de IA', instruction: 'Recopila titulares.', tool: 'research', dependsOn: [], risks: [] },
        { id: 'infografia', title: 'Generar la infografía', instruction: 'Crea el PNG.', tool: 'image', dependsOn: ['buscar'], risks: [] },
      ],
    }]
    current.steps = {
      buscar: { state: 'done', output: 'Titulares listos' },
      infografia: { state: 'queued' },
    }
    return { value: current, mission: current }
  }))

  await asUser(owner, () => engine.chat(created.id, 'Incluye también precios y fuentes en la infografía PNG.'))
  assert.ok(receivedContext[0]?.includes('Estado de la misión: running'))
  assert.ok(receivedContext[0]?.includes('[queued] Generar la infografía (image)'))
  assert.equal(receivedCallContext?.imageGeneration, true)
})

test('renderInfographicPng no corta fuentes largas en mitad de palabra ni parte porcentajes en dos líneas', () => {
  const longFooter = 'Fuentes verificadas: Reuters, Bloomberg, TechCrunch, El País Tecnología, Expansión Digital, Xataka IA, MIT Technology Review, IA Cluster España.'
  const svg = buildInfographicSvg(infographicSchema.parse({
    title: 'Resumen verificado de IA',
    highlights: [{ value: '43 %', label: 'Ahorro medio validado en despliegues 2026' }],
    cards: [
      {
        tag: 'Actualidad',
        date: '7 dic 2026',
        headline: 'Dos noticias verificadas en fecha',
        summary: 'Se reportan únicamente las fuentes contrastadas dentro de la ventana temporal pedida.',
        source: 'Reuters',
        accent: 'blue',
      },
    ],
    footer: longFooter,
  }))
  assert.ok(svg.includes('IA Cluster España.'), 'El pie de fuentes debe renderizarse íntegro sin truncar palabras')
  assert.ok(svg.includes('43\u00A0%'), 'El número y el símbolo % deben mantenerse unidos en la misma línea')
})
