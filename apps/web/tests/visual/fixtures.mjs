export const clock = new Date('2026-10-01T10:00:00Z')
export const goal = 'Diseña un cartel para la inauguración'
export const id = 'a'.repeat(64)

const poster = { version: 1, at: +clock, background: '#141a24', titleSize: 30,
  title: 'Inauguración', subtitle: 'Estudio Norte · Sábado 19:00', action: 'Reserva tu plaza' }
const nodes = ['Composición', 'Texto', 'Imágenes'].map((title, index) => ({
  id: 'draft-' + index, title, tool: 'draft', instruction: title, risks: [], dependsOn: [],
}))
const mission = { id, goal, state: 'completed', createdAt: +clock, design: true,
  plan: [{ version: 1, nodes }],
  steps: Object.fromEntries(nodes.map(node => [node.id, { state: 'done' }])), decisions: [], events: [],
  chat: [{ role: 'assistant', text: 'Preparo el cartel en el lienzo. Podrás tocar cada capa como en Figma.' }] }
const topics = [
  ['Ventas online', '+12% este mes', [4, 6, 5, 8, 7, 9, 11, 10, 13, 12]],
  ['Tu web', '1.240 visitas · 7 días', [6, 5, 7, 6, 8, 9, 8, 10, 9, 11]],
  ['Competencia', '3 novedades hoy', [3, 4, 3, 5, 4, 6, 5, 5, 7, 6]],
]
const routines = [
  ['Resumen del día', 'Cada día · 08:00', 'Cada mañana: lo que pasó, lo que viene y lo que necesita tu OK.'],
  ['Revisar reseñas nuevas', 'Lunes · 09:00', 'Te resume las reseñas nuevas y propone respuestas.'],
  ['Vigilar el precio de la impresora', 'Cada hora', 'Te aviso cuando baje de precio. No compro nada sin preguntarte.'],
]
const rules = [
  ...topics.map(([title, text, values], i) => ({ id: 'topic-' + i, title, active: true, nextAt: null,
    trigger: { kind: 'monitor', format: 'json' }, action: { kind: 'notice', text },
    observations: values.map((value, index) => ({ at: +clock - (values.length - index) * 86400000, value })) })),
  ...routines.map(([title, humanSchedule, goal], i) => ({ id: 'routine-' + i, title, active: i < 2, nextAt: null, humanSchedule,
    trigger: { kind: 'schedule', everyMinutes: [1440, 10080, 60][i] }, action: { kind: 'mission', goal } })),
]

export async function installFixture(page) {
  const designVersion = (page.viewportSize()?.width ?? 1440) <= 767 ? poster :
    { ...poster, subtitle: 'Estudio Norte\nSábado · 19:00 · Calle Mayor' }
  await page.clock.setFixedTime(clock)
  await page.addInitScript(() => localStorage.setItem('nexo.brisa.local.first-use', 'done'))
  const api = {
    health: { service: 'nexo', ownerAccess: true },
    models: { default: 'scripted', models: [{ id: 'scripted', available: true }] },
    'me/settings': { theme: 'light' },
    routines: [],
    day: { missions: [], working: 0, pending: 0 },
    timeline: { missions: [], nextCursor: null },
    automations: rules,
    agenda: { next: rules, recent: [], pendingEmail: [] },
    browser: { available: true },
    ['missions/' + id]: { ...mission, designVersion },
    ['missions/' + id + '/design']: { revisions: [designVersion] },
  }
  await page.route('**/v1/**', route => {
    const path = new URL(route.request().url()).pathname.slice(4)
    return Object.hasOwn(api, path) ? route.fulfill({ json: api[path] }) : route.fulfill({ status: 404, json: { message: 'Ruta no disponible en este fixture' } })
  })
}
