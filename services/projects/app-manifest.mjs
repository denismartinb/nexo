// P22 · Manifiesto de Nexo Data (`nexo-data.json`): qué colecciones tiene una app, cómo clasifica y qué tareas
// programadas declara. Lo validan el verificador del Runner (antes de entregar) y la publicación (antes de dar de alta
// el backend), con los mismos mensajes, para que el agente pueda corregirlo. Sin dependencias: lo copian la imagen de
// la pasarela (`services/projects`) y la del Runner.

export const MANIFEST_LIMITS = Object.freeze({ collections: 8, labels: 20, tasks: 5 })
const NAME = /^[a-z][a-z0-9_]{0,31}$/
const FIELD = /^[A-Za-z][A-Za-z0-9_]{0,39}$/
const DOC_ID = /^[A-Za-z0-9_-]{1,64}$/
const PERIODS = ['day', 'week', 'month']
const plain = value => !!value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype
const text = (value, max) => typeof value === 'string' && value.trim().length > 0 && value.length <= max

/** Valida el manifiesto que el agente escribe junto a la app. Lanza un error legible para el verificador. */
export function parseManifest(source) {
  let raw
  try { raw = typeof source === 'string' ? JSON.parse(source) : source } catch { throw new Error('nexo-data.json no es JSON válido.') }
  const fail = message => { throw new Error('nexo-data.json: ' + message) }
  if (!plain(raw) || raw.version !== 1) fail('falta "version": 1.')
  if (!plain(raw.collections)) fail('falta "collections".')
  const names = Object.keys(raw.collections)
  if (!names.length || names.length > MANIFEST_LIMITS.collections) fail(`entre 1 y ${MANIFEST_LIMITS.collections} colecciones.`)
  const collections = {}
  for (const name of names) {
    if (!NAME.test(name)) fail(`nombre de colección no válido: «${name}» (minúsculas, cifras y _).`)
    const spec = raw.collections[name]
    if (!plain(spec)) fail(`la colección «${name}» debe ser un objeto.`)
    collections[name] = { label: text(spec.label, 60) ? spec.label.trim() : name }
  }
  const field = (value, where) => { if (!FIELD.test(value ?? '')) fail(`campo no válido en ${where}.`); return value }
  const collection = (value, where) => { if (!Object.hasOwn(collections, value ?? '')) fail(`${where} usa una colección que no está en "collections".`); return value }
  let classify
  if (raw.classify !== undefined) {
    const c = raw.classify
    if (!plain(c)) fail('"classify" debe ser un objeto.')
    const labels = Array.isArray(c.labels) ? [...new Set(c.labels.filter(l => text(l, 40)).map(l => l.trim()))] : []
    if (labels.length < 2 || labels.length > MANIFEST_LIMITS.labels) fail(`"classify.labels": entre 2 y ${MANIFEST_LIMITS.labels} categorías.`)
    const rules = {}
    if (c.rules !== undefined) {
      if (!plain(c.rules)) fail('"classify.rules" debe ser un objeto categoría → palabras.')
      for (const [label, words] of Object.entries(c.rules)) {
        if (!labels.includes(label)) fail(`"classify.rules" usa «${label}», que no está en las categorías.`)
        if (!Array.isArray(words) || words.length > 50 || !words.every(w => text(w, 40))) fail(`"classify.rules.${label}": hasta 50 palabras.`)
        rules[label] = words.map(w => fold(w))
      }
    }
    const fallback = c.fallback === undefined ? labels.at(-1) : c.fallback
    if (!labels.includes(fallback)) fail('"classify.fallback" debe ser una de las categorías.')
    classify = { collection: collection(c.collection, '"classify"'), text: field(c.text, '"classify.text"'),
      target: field(c.target, '"classify.target"'), labels, rules, fallback }
  }
  const tasks = []
  if (raw.tasks !== undefined) {
    if (!Array.isArray(raw.tasks) || raw.tasks.length > MANIFEST_LIMITS.tasks) fail(`"tasks": hasta ${MANIFEST_LIMITS.tasks}.`)
    for (const t of raw.tasks) {
      if (!plain(t) || !/^[a-z0-9-]{1,40}$/.test(t.id ?? '')) fail('cada tarea necesita un "id" (minúsculas, cifras y guiones).')
      if (tasks.some(other => other.id === t.id)) fail(`tarea repetida: «${t.id}».`)
      if (!['threshold', 'digest'].includes(t.kind)) fail(`la tarea «${t.id}» debe ser "threshold" o "digest".`)
      const period = t.period ?? 'month'
      if (!PERIODS.includes(period)) fail(`la tarea «${t.id}»: "period" es day, week o month.`)
      const task = { id: t.id, kind: t.kind, collection: collection(t.collection, `la tarea «${t.id}»`), sum: field(t.sum, `la tarea «${t.id}»`),
        date: t.date === undefined ? undefined : field(t.date, `la tarea «${t.id}»`), period,
        subject: text(t.subject, 120) ? t.subject.trim() : (t.kind === 'threshold' ? 'Has superado tu límite' : 'Tu resumen'),
        unit: text(t.unit, 8) ? t.unit.trim() : '' }
      if (t.kind === 'threshold') {
        if (typeof t.above === 'number' && Number.isFinite(t.above) && t.above >= 0) task.above = t.above
        else if (plain(t.above) && DOC_ID.test(t.above.id ?? '')) {
          task.above = { collection: collection(t.above.collection, `el umbral de «${t.id}»`), id: t.above.id, field: field(t.above.field, `el umbral de «${t.id}»`) }
        } else fail(`la tarea «${t.id}» necesita "above": un número o {collection, id, field}.`)
      } else {
        task.hour = Number.isInteger(t.hour) && t.hour >= 0 && t.hour <= 23 ? t.hour : 8
      }
      tasks.push(task)
    }
  }
  const timeZone = typeof raw.timeZone === 'string' && validZone(raw.timeZone) ? raw.timeZone : 'Europe/Madrid'
  return { version: 1, collections, ...(classify ? { classify } : {}), tasks, timeZone }
}

function validZone(zone) { try { new Intl.DateTimeFormat('es', { timeZone: zone }); return true } catch { return false } }
export const fold = value => String(value).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()
