// Nexo v2.2 · Enrutador de Inicio  (contract v2, after the independent review)
// Two decisions every time the user writes in Inicio:
//   1. Which mission? matchMission → continue | ask | new | routine_edit | answer_pending
//   2. Which models? planTeam → threads, each with model + effort chosen by pickModel
// Pure and deterministic. It lands in packages/contracts/src/router.ts and its test joins CI.
//
// What is heuristic and what is authoritative:
//   · profileMission() here is an INSTANT HINT (and the offline fallback). The authoritative profile is one
//     Haiku 5.5 structured-output call that returns MissionProfile (source:'model'). Never forced tool_choice.
//   · MATCH thresholds are provisional: calibrate on the labelled set (≥300 pairs) before enabling auto-continue.
//   · EST token figures are priors: replace with telemetry (estimate-vs-actual loop).

export const ROUTER_CONTRACT_VERSION = 2

// ───────────────────────────── 1 · Model registry ─────────────────────────────

export type ModelId =
  | 'claude-fable-5-2' | 'claude-opus-5-5' | 'claude-sonnet-5-5' | 'claude-haiku-5-5'
  | 'gemini-4-carbon' | 'gemini-4-neon' | 'gemini-4-hydrogen' | 'gemini-2.5-flash'
export type Family = 'claude' | 'gemini'
export type Effort = 'low' | 'medium' | 'high' | 'xhigh'   // 'max' is never used in production paths
export type Tier = 0 | 1 | 2 | 3 | 4

export type ModelCard = {
  id: ModelId; label: string; family: Family; tier: Tier
  // Can it drive the Runner's agent loop (Claude Agent SDK)? Only Claude today.
  // Gemini models are used for single calls: grounded search, extraction, second opinions, vision critique.
  agentLoop: boolean
  groundedSearch: boolean
  // Cents per million tokens. Claude: Anthropic list price. Gemini 4: third-party listings. VERIFY on Vertex.
  price: { input: number; output: number; cachedInput: number; cacheWrite: number }
  efforts: Effort[]; defaultEffort: Effort
  // Measured in mov-dev19 (global) on 7 Dec 2026. 'quota' = enabled but quota is 0; 'off' = not enabled.
  dev19: 'ok' | 'quota' | 'off'
  note: string
}

const E4: Effort[] = ['low', 'medium', 'high', 'xhigh']
export const MODELS: Record<ModelId, ModelCard> = {
  'claude-fable-5-2': { id: 'claude-fable-5-2', label: 'Fable 5.2', family: 'claude', tier: 4, agentLoop: true, groundedSearch: false,
    price: { input: 800, output: 4000, cachedInput: 20, cacheWrite: 1000 }, efforts: E4, defaultEffort: 'high', dev19: 'quota',
    note: 'Plan and architecture of complex missions, final review of software, rescue when Opus fails. Needs 30-day retention.' },
  'claude-opus-5-5': { id: 'claude-opus-5-5', label: 'Opus 5.5', family: 'claude', tier: 3, agentLoop: true, groundedSearch: false,
    price: { input: 400, output: 2000, cachedInput: 20, cacheWrite: 500 }, efforts: E4, defaultEffort: 'medium', dev19: 'ok',
    note: 'Default executor: code, design, long agent work, browser with judgement.' },
  'claude-sonnet-5-5': { id: 'claude-sonnet-5-5', label: 'Sonnet 5.5', family: 'claude', tier: 2, agentLoop: true, groundedSearch: false,
    price: { input: 200, output: 1000, cachedInput: 10, cacheWrite: 250 }, efforts: E4, defaultEffort: 'high', dev19: 'off',
    note: 'Research loops, analysis, read-only browsing, writing, routine runs.' },
  'claude-haiku-5-5': { id: 'claude-haiku-5-5', label: 'Haiku 5.5', family: 'claude', tier: 0, agentLoop: true, groundedSearch: false,
    // ≤100K prompt tokens PER REQUEST; ×5 above. costOf applies it per request.
    price: { input: 10, output: 50, cachedInput: 1, cacheWrite: 12.5 }, efforts: E4, defaultEffort: 'medium', dev19: 'ok',
    note: 'Profile and routing, titles, extraction against a schema, recurring summaries.' },
  'gemini-4-carbon': { id: 'gemini-4-carbon', label: 'Gemini 4 Carbon', family: 'gemini', tier: 4, agentLoop: false, groundedSearch: true,
    price: { input: 400, output: 2000, cachedInput: 40, cacheWrite: 0 }, efforts: E4, defaultEffort: 'high', dev19: 'ok',
    note: 'Second opinion from another family on plans and final deliverables (single call over the handoff brief).' },
  'gemini-4-neon': { id: 'gemini-4-neon', label: 'Gemini 4 Neon', family: 'gemini', tier: 3, agentLoop: false, groundedSearch: true,
    price: { input: 300, output: 1500, cachedInput: 15, cacheWrite: 0 }, efforts: E4, defaultEffort: 'high', dev19: 'ok',
    note: 'Second opinions, analysis and vision critique in one call. Candidate executor once an adapter lets it drive the loop.' },
  'gemini-4-hydrogen': { id: 'gemini-4-hydrogen', label: 'Gemini 4 Hydrogen', family: 'gemini', tier: 1, agentLoop: false, groundedSearch: true,
    price: { input: 150, output: 750, cachedInput: 8, cacheWrite: 0 }, efforts: ['low', 'medium', 'high'], defaultEffort: 'medium', dev19: 'ok',
    note: 'Grounded search tool (queries → sources), fast extraction.' },
  'gemini-2.5-flash': { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash', family: 'gemini', tier: 1, agentLoop: false, groundedSearch: true,
    price: { input: 30, output: 250, cachedInput: 8, cacheWrite: 0 }, efforts: ['low', 'medium'], defaultEffort: 'low', dev19: 'ok',
    note: 'Search tool of the current cut. Check its retirement date; kept only as fallback.' },
}
export const ALL_MODELS = Object.keys(MODELS) as ModelId[]
export const DEV19_AVAILABLE = ALL_MODELS.filter(m => MODELS[m].dev19 === 'ok')
// Grounded search is a TOOL called from a Claude loop, not a thread. Configurable alias, first available wins.
/**
 * Búsqueda con Google. Medido en dev19 el 9-dic-2026 con un encargo de hoteles: 2.5 Flash (esfuerzo low) 6 s y 5 fuentes;
 * Hydrogen 45 s con esfuerzo medium (se cortaba a 60 s y la reserva no llegaba a ejecutarse) y 20 s con low. Primero el
 * rápido; Hydrogen queda de reserva. Esfuerzo y plazo por modelo en SEARCH_SETTINGS.
 */
export const SEARCH_TOOL: ModelId[] = ['gemini-2.5-flash', 'gemini-4-hydrogen']
export const SEARCH_SETTINGS: Partial<Record<ModelId, { effort: Effort; timeoutMs: number }>> = {
  'gemini-2.5-flash': { effort: 'low', timeoutMs: 20_000 },
  'gemini-4-hydrogen': { effort: 'low', timeoutMs: 30_000 },
}
export const GROUNDING_FEE_CENTS = 1.4 // per grounded request after the free tier (VERIFY on Vertex)
// Embeddings for routing and memory (P13). Not a thread model, so not in MODELS: priced here, like the search fee.
export const EMBEDDING_MODEL = 'gemini-embedding-001'
export const EMBEDDING_CENTS_PER_MTOK = 15 // input only; ≈ 4 characters per token
export function embeddingCost(chars: number) { return Math.ceil(chars / 4) * EMBEDDING_CENTS_PER_MTOK / 1_000_000 }

export type Usage = { input: number; output: number; cacheRead?: number; cacheWrite?: number; requests?: number; searches?: number }
export function costOf(model: ModelId, u: Usage): number {
  const p = MODELS[model].price
  const perReq = (u.input + (u.cacheRead ?? 0) + (u.cacheWrite ?? 0)) / Math.max(1, u.requests ?? 1)
  const k = model === 'claude-haiku-5-5' && perReq > 100_000 ? 5 : 1
  return (k * (p.input * u.input + p.output * u.output + p.cachedInput * (u.cacheRead ?? 0) + p.cacheWrite * (u.cacheWrite ?? 0))) / 1_000_000
    + (u.searches ?? 0) * GROUNDING_FEE_CENTS
}

// ───────────────────────────── 2 · Mission profile ─────────────────────────────

export type ThreadKind =
  | 'route' | 'plan' | 'research' | 'browse' | 'measure' | 'extract' | 'analyze'
  | 'code' | 'design' | 'write' | 'verify' | 'second_opinion' | 'monitor'
// loop = needs the agent loop with tools (Claude only today) · call = one structured call (any family)
export const MODE: Record<ThreadKind, 'loop' | 'call'> = {
  route: 'call', plan: 'loop', research: 'loop', browse: 'loop', measure: 'loop', extract: 'call', analyze: 'loop',
  code: 'loop', design: 'loop', write: 'call', verify: 'loop', second_opinion: 'call', monitor: 'loop',
}

export type Deliverable = 'answer' | 'report' | 'email' | 'list' | 'app' | 'script' | 'document' | 'action'
export type MissionProfile = {
  source: 'heuristic' | 'model'
  deliverable: Deliverable
  recurring: boolean         // schedule («cada mañana») or watch («avísame si baja»)
  web: 'none' | 'search' | 'browse'
  software: 'none' | 'script' | 'app'
  design: boolean
  structuredData: boolean
  metrics: boolean
  emailToSelf: boolean       // «envíame», «dame un email»: Nexo's own channel, recipient bound server-side, no OK
  emailToOthers: boolean     // any other recipient, or an app that emails people: provider/connector + OK
  readsMailbox: boolean      // Gmail connector
  usesCalendar: boolean      // Calendar connector
  action: boolean            // book, buy, pay, publish: effects outside Nexo
  constraints: number
  complexity: 1 | 2 | 3
}

const has = (re: RegExp, s: string) => re.test(s)
export function fold(s: string) { return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase() }

export function profileMission(goal: string): MissionProfile {
  const g = fold(goal)
  const schedule = has(/\b(todas? las? (mananas|noches|tardes|semanas|dias)|cada (dia|manana|noche|lunes|martes|miercoles|jueves|viernes|sabado|domingo|semana|mes|hora)|diari(o|a|amente)|semanal(mente)?|a diario|todos los (dias|lunes|martes|miercoles|jueves|viernes|meses)|every (day|morning|week))\b/, g)
  const watch = has(/\b(monitoriza|vigila|avisame( por (e-?mail|correo))? (si|cuando)|cuando (baje|suba|cambie|haya|salga)|cada vez que)\b/, g)
  // Software needs a BUILD verb and a software noun: «programa una reunión» is not software.
  const buildVerb = /\b(desarrolla|construye|crea|creame|hazme|haz|implementa|programa|monta|disena|build|develop|create)\b/
  const appNoun = /\b(webapp|web app|aplicacion web|aplicacion|app|mini-?app|dashboard|plataforma|landing|sitio web|pagina web)\b/
  const scriptNoun = /\b(script|funcion|macro|consulta sql|query|regex|snippet|comando)\b/
  const app = has(buildVerb, g) && has(appNoun, g)
  const script = !app && has(buildVerb, g) && has(scriptNoun, g)
  const design = has(/\b(ux|ui|interfaz|hig|estetic\w*|visual)\b/, g) || (app && has(/\b(disen\w+|apple)\b/, g))
  const metrics = has(/\b(metricas?|performance|rendimiento|lighthouse|core web vitals|lcp|cls|inp|ttfb|latencia|kpis?|tiempo de (carga|build))\b/, g)
  const action = has(/\b(reserva(me)?|compra(me)?|paga|contrata|publica|cancela|da(me)? de (alta|baja)|rellena|inscribe(me)?)\b/, g)
  const login = has(/\b(inicia sesion|login|mi cuenta|area (de )?clientes?|con mi usuario|portal)\b/, g)
  const site = has(/https?:\/\/|\b[a-z0-9-]+\.(es|com|org|net|io|dev|app)\b|\bmi (web|sitio|pagina)\b/, g)
  const search = has(/\b(busca|encuentra|compara|investiga|precios?|hoteles?|vuelos?|ofertas?|mejores|cuales son|noticias|novedades|actualidad|ultimas (entradas|publicaciones)|search|find|news)\b/, g)
  const M = '(?:e-?mails?|correos?)'
  const self = new RegExp(String.raw`\b(dame|enviame|mandame|avisame|notificame|recibir|me (envies|mandes|avises|llegue))\b[^.]{0,50}\b${M}\b|\b${M} a mi\b|\b(resumen|alertas?|avisos?|informe) por ${M}\b`)
  const others = new RegExp(String.raw`\b(envia|manda|escribe|responde|reenvia)\b[^.]{0,30}\b${M}\b[^.]{0,20}\b(a|para) (?!mi( mismo)?( (con|cada|todos|todas|por|y|el|la|los|las|cuando|si)\b|\s*[.,;!?]|\s*$))\w+|\b(enviale|mandale|escribele)s?\b|\b${M} a (mis|los|las|sus|todos) \w+`)
  const appMail = app && has(new RegExp(String.raw`\b(alertas?|avis\w+|notific\w+|enviar)\b[^.]{0,30}\b${M}\b`), g)
  const emailToOthers = has(others, g) || appMail
  const emailToSelf = !emailToOthers && has(self, g)
  const readsMailbox = has(/\b(mi|mis|del|de mi) (gmail|bandeja|buzon|correos?|emails?|inbox)\b|\b(lee|revisa|archiva|resume|responde a) (mis |los )?(correos|emails)\b/, g)
  const usesCalendar = has(/\b(mi (calendario|agenda)|mis reuniones|programa(me)? una (reunion|cita)|agenda(me)? una|pon(me)? en (el|mi) calendario)\b/, g)
  // Constraints: quantities with a unit or a limit, not every number.
  const constraints = Math.min(6, (g.match(/\b\d+([.,]\d+)?\s?(€|eur\b|euros\b|personas?\b|noches?\b|dias?\b|km\b|horas?\b|min\b)/g) ?? []).length
    + (g.match(/\bdel \d+ al \d+\b/g) ?? []).length
    + (has(/\b(menos de|maximo|hasta|como mucho|entre|minimo|al menos)\b/, g) ? 1 : 0) + (has(/\b(centro|cerca de|en el barrio)\b/, g) ? 1 : 0))
  const structuredData = metrics || has(/\b(precios?|tarifas?|eur|euros|fechas?|noches?|gastos?|tabla|comparativa)\b|€/, g)
  const recurring = schedule || watch
  const browse = action || login || (site && !search && !app && !metrics)
  const deliverable: Deliverable = app ? 'app' : script ? 'script' : action ? 'action' : emailToSelf || emailToOthers ? 'email'
    : search && structuredData ? 'list' : has(/\b(informe|documento|pdf|presentacion|report)\b/, g) ? 'document' : 'answer'
  const parts = [recurring, design, browse, search, metrics, emailToSelf || emailToOthers].filter(Boolean).length
  const deep = has(/\b(a fondo|exhaustiv\w+|en profundidad|\d+ paginas|estudio de mercado|due diligence)\b/, g)
  const complexity: 1 | 2 | 3 = app || deep || (recurring && (metrics || browse)) ? 3 : script || parts >= 2 || constraints >= 3 || action ? 2 : 1
  return { source: 'heuristic', deliverable, recurring, web: browse ? 'browse' : search || metrics ? 'search' : 'none',
    software: app ? 'app' : script ? 'script' : 'none', design, structuredData, metrics, emailToSelf, emailToOthers,
    readsMailbox, usesCalendar, action, constraints, complexity }
}

// ───────────────────────────── 3 · Model policy ─────────────────────────────

export type Stakes = 'normal' | 'high' // high: effects outside Nexo, alerts the user will act on, user code, money
export type ThreadSpec = { id: string; kind: ThreadKind; title: string; dependsOn?: string[]; stakes?: Stakes; reviews?: string }
export type ModelChoice = { model: ModelId; effort: Effort; why: string; tool?: ModelId }
export type PolicyCtx = {
  profile: MissionProfile
  available?: ModelId[]                              // enabled + with quota in this environment (config or probe job)
  attempt?: number                                   // executor retries after a failed verification. Never applied to verify.
  budgetTight?: boolean                              // remaining budget < estimated cost of what is left
  ceiling?: Tier; floor?: Tier                       // Ajustes › Calidad: Ahorro = ceiling 2 · Máxima = floor 3
  overrides?: RoleOverrides                         // champions decided by the eval suite (evals/roles.json, P26)
}

// Ordered candidates per role: the first usable one wins. Priors until the eval suite assigns champions.
type Cand = [ModelId, Effort]
function candidates(t: ThreadSpec, p: MissionProfile): { list: Cand[]; why: string } {
  const high = t.stakes === 'high'
  switch (t.kind) {
    case 'route': return { list: [['claude-haiku-5-5', 'low'], ['gemini-4-hydrogen', 'low']], why: 'Profile and decide fast at minimal cost.' }
    case 'plan': return p.complexity === 3
      ? { list: [['claude-fable-5-2', 'high'], ['claude-opus-5-5', 'xhigh']], why: 'App or long-horizon mission: the plan and its acceptance criteria decide the outcome.' }
      : p.complexity === 2
        ? { list: [['claude-opus-5-5', 'medium'], ['claude-sonnet-5-5', 'high']], why: 'Several steps and constraints.' }
        : { list: [['claude-sonnet-5-5', 'medium'], ['claude-haiku-5-5', 'high'], ['claude-opus-5-5', 'low']], why: 'Simple task: short plan.' }
    case 'research': return high || p.complexity === 3
      ? { list: [['claude-opus-5-5', 'medium'], ['claude-sonnet-5-5', 'high']], why: 'Research loop that decides what to search, read and discard.' }
      : { list: [['claude-sonnet-5-5', 'high'], ['claude-opus-5-5', 'medium'], ['claude-haiku-5-5', 'high']], why: 'Search-read-compare loop; the search itself is a grounded tool.' }
    case 'browse': return high
      ? { list: [['claude-opus-5-5', 'high'], ['claude-fable-5-2', 'high']], why: 'Live browser with forms or effects: judgement before cost.' }
      : { list: [['claude-sonnet-5-5', 'high'], ['claude-opus-5-5', 'medium']], why: 'Read-only browsing.' }
    case 'measure': return { list: [['claude-haiku-5-5', 'medium'], ['claude-sonnet-5-5', 'medium'], ['claude-opus-5-5', 'low']], why: 'Calls typed measuring tools; the numbers come from the tool, not from the model.' }
    case 'extract': return { list: [['claude-haiku-5-5', 'medium'], ['gemini-4-hydrogen', 'medium'], ['claude-sonnet-5-5', 'medium']], why: 'Fields against a schema; a deterministic check validates them.' }
    case 'analyze': return high
      ? { list: [['claude-opus-5-5', 'high'], ['claude-sonnet-5-5', 'xhigh']], why: 'Analysis that triggers alerts or decisions; the arithmetic runs in code.' }
      : { list: [['claude-sonnet-5-5', 'high'], ['claude-opus-5-5', 'medium']], why: 'Compare figures and trends; the arithmetic runs in code.' }
    case 'code': return { list: [['claude-opus-5-5', p.complexity === 3 ? 'high' : 'medium'], ['claude-fable-5-2', 'high']], why: 'Best quality/price for agentic code.' }
    case 'design': return { list: [['claude-opus-5-5', 'high'], ['claude-fable-5-2', 'high']], why: 'Visual system and critique of screenshots with vision.' }
    case 'write': return p.recurring
      ? { list: [['claude-haiku-5-5', 'medium'], ['gemini-4-hydrogen', 'medium'], ['claude-sonnet-5-5', 'medium']], why: 'Recurring summary on a fixed template.' }
      : { list: [['claude-sonnet-5-5', 'medium'], ['claude-opus-5-5', 'low'], ['gemini-4-neon', 'medium']], why: 'Clear final text for the user.' }
    case 'second_opinion': return { list: [['gemini-4-carbon', 'high'], ['gemini-4-neon', 'high']], why: 'Another family reads the plan or the result: its errors are not correlated with the executor\'s.' }
    case 'monitor': return { list: [['claude-sonnet-5-5', 'medium'], ['claude-haiku-5-5', 'high'], ['claude-opus-5-5', 'low']], why: 'Each run follows the frozen plan.' }
    case 'verify': return { list: [], why: '' } // computed from the executor: see verifierFor
  }
}

// Highest rung an executor may reach by escalation, per kind. Mechanical work never escalates to Fable.
const TOP: Record<ThreadKind, Cand> = {
  route: ['claude-haiku-5-5', 'high'], measure: ['claude-opus-5-5', 'medium'], extract: ['claude-opus-5-5', 'medium'],
  write: ['claude-opus-5-5', 'high'], monitor: ['claude-opus-5-5', 'high'], research: ['claude-opus-5-5', 'xhigh'],
  analyze: ['claude-fable-5-2', 'high'], browse: ['claude-fable-5-2', 'high'], plan: ['claude-fable-5-2', 'xhigh'],
  code: ['claude-fable-5-2', 'xhigh'], design: ['claude-fable-5-2', 'xhigh'], verify: ['claude-fable-5-2', 'high'],
  second_opinion: ['gemini-4-carbon', 'xhigh'],
}
export const MAX_ATTEMPTS = 3 // then «Necesito algo». Never auto-accept.

const usable = (m: ModelId, kind: ThreadKind, ctx: PolicyCtx) =>
  (!ctx.available || ctx.available.includes(m)) && (MODE[kind] === 'call' || MODELS[m].agentLoop)
  && (ctx.ceiling === undefined || MODELS[m].tier <= ctx.ceiling)

export class NoModelAvailable extends Error {}
const CHEAPABLE: ThreadKind[] = ['research', 'extract', 'write', 'monitor', 'measure']

export function pickModel(t: ThreadSpec, ctx: PolicyCtx, executor?: ModelChoice): ModelChoice {
  if (t.kind === 'verify') return verifierFor(executor ?? pickModel({ ...t, kind: 'code' }, { ...ctx, attempt: 0 }), ctx)
  const base = candidates(t, ctx.profile)
  let list: Cand[] = [...(ctx.overrides?.[t.kind] ?? []).map(o => typeof o === 'string' ? [o, MODELS[o].defaultEffort] as Cand
    : [o.model, MODELS[o.model].efforts.includes(o.effort ?? MODELS[o.model].defaultEffort) ? o.effort ?? MODELS[o.model].defaultEffort : MODELS[o.model].defaultEffort] as Cand), ...base.list]
  const attempt = Math.min(ctx.attempt ?? 0, MAX_ATTEMPTS)
  // Budget: only mechanical work is cheapened; never high stakes and never an escalated retry.
  if (ctx.budgetTight && CHEAPABLE.includes(t.kind) && t.stakes !== 'high' && attempt === 0)
    list = [...list].sort((a, b) => MODELS[a[0]].price.output - MODELS[b[0]].price.output)
  if (ctx.floor !== undefined && MODE[t.kind] === 'loop' && !CHEAPABLE.includes(t.kind)) {
    const up = list.filter(c => MODELS[c[0]].tier >= ctx.floor!)
    if (up.length) list = up
  }
  // Safety net: if none of the role's candidates is enabled here, take the nearest usable model of the same family
  // (then of any family, for single calls). A second opinion must stay in another family, or it is skipped.
  const first = MODELS[list[0][0]]
  const tail = t.kind === 'second_opinion' ? [] : ALL_MODELS.filter(m => !list.some(c => c[0] === m))
    .sort((x, y) => Number(MODELS[x].family !== first.family) - Number(MODELS[y].family !== first.family) || Math.abs(MODELS[x].tier - first.tier) - Math.abs(MODELS[y].tier - first.tier) || MODELS[y].tier - MODELS[x].tier)
    .map(m => [m, MODELS[m].defaultEffort] as Cand)
  const ok = [...list, ...tail].filter(c => usable(c[0], t.kind, ctx))
  if (!ok.length) throw new NoModelAvailable(`No model available for ${t.kind}`)
  let [model, effort] = ok[0]
  let why = base.why
  if (list[0][0] !== model) why += ` · ${MODELS[list[0][0]].label} is not available here: ${MODELS[model].label}`
  // Quality escalation: 1 → one effort step up · 2 → next usable model up in the same family · 3 → the top of this kind.
  if (attempt >= 1) {
    const top = TOP[t.kind]
    const fit = (e: Effort, m: ModelId) => MODELS[m].efforts.includes(e) ? e : MODELS[m].efforts[MODELS[m].efforts.length - 1]
    const ladder = ALL_MODELS.filter(m => MODELS[m].family === MODELS[model].family && usable(m, t.kind, ctx) && MODELS[m].tier <= MODELS[top[0]].tier)
      .sort((a, b) => MODELS[a].tier - MODELS[b].tier)
    const higher = ladder.filter(m => MODELS[m].tier > MODELS[model].tier)
    const stepUp = () => { const e = MODELS[model].efforts; effort = e[Math.min(e.indexOf(effort) + 1, e.length - 1)] }
    if (attempt === 1) stepUp()
    else if (attempt === 2) { if (higher.length) { model = higher[0]; effort = fit(MODELS[model].defaultEffort, model) } else { stepUp(); stepUp() } }
    else { if (higher.length) model = higher[higher.length - 1]; effort = fit(model === top[0] ? top[1] : 'xhigh', model) }
    why += ` · retry ${attempt}: ${MODELS[model].label} ${effort}`
  }
  const tool = t.kind === 'research' ? SEARCH_TOOL.find(m => !ctx.available || ctx.available.includes(m)) : undefined
  return { model, effort, why, ...(tool ? { tool } : {}) }
}

// The verifier never grades below the executor: tier ≥ executor, a different model when one exists, its own context.
// It is NOT escalated by attempt, so verdicts are comparable across retries.
export function verifierFor(executor: ModelChoice, ctx: PolicyCtx): ModelChoice {
  const et = MODELS[executor.model].tier
  // Fable as verifier is reserved for apps and for actions with effects, or when the executor itself is Fable.
  const strict = ctx.profile.software === 'app' || ctx.profile.action || et >= 4
  const pool = ALL_MODELS.filter(m => MODELS[m].agentLoop && (!ctx.available || ctx.available.includes(m)) && MODELS[m].tier >= Math.max(et, 2) && (strict || MODELS[m].tier < 4))
    .sort((a, b) => Number(a === executor.model) - Number(b === executor.model) || MODELS[a].tier - MODELS[b].tier)
  const model = pool[0] ?? executor.model
  return { model, effort: MODELS[model].tier >= 4 ? 'medium' : 'high',
    why: model === executor.model
      ? `Only ${MODELS[model].label} can verify here: fresh context, and the second opinion from another family becomes mandatory.`
      : `Independent check by ${MODELS[model].label} (≥ the executor), with its own context and read-only tools.` }
}

// Availability fallback is NOT quality escalation: on 429/529/refusal the broker takes the next usable candidate.
export function fallbackChain(t: ThreadSpec, ctx: PolicyCtx): ModelId[] {
  if (t.kind === 'verify') return ALL_MODELS.filter(m => MODELS[m].agentLoop && MODELS[m].tier >= 2 && (!ctx.available || ctx.available.includes(m)))
  return [...new Set(candidates(t, ctx.profile).list.map(c => c[0]).filter(m => usable(m, t.kind, ctx)))]
}

// ───────────────────────────── 4 · Team ─────────────────────────────

export type TeamThread = ThreadSpec & { choice: ModelChoice; est: Usage; estCents: number }
export type Team = { profile: MissionProfile; threads: TeamThread[]; estCents: number; perRunCents?: number; budgetCents: number; needsBudgetOk: boolean }

// Token priors per thread. Each thread starts on a cold cache (caches are per model), so it pays a cache write.
const EST: Record<ThreadKind, Usage> = {
  route: { input: 3_000, output: 300, requests: 1 },
  plan: { input: 12_000, output: 8_000, cacheWrite: 12_000, requests: 2 },
  research: { input: 30_000, output: 6_000, cacheWrite: 15_000, cacheRead: 90_000, requests: 8, searches: 6 },
  browse: { input: 40_000, output: 8_000, cacheWrite: 15_000, cacheRead: 200_000, requests: 20 },
  measure: { input: 15_000, output: 2_000, cacheWrite: 10_000, cacheRead: 30_000, requests: 5 },
  extract: { input: 60_000, output: 4_000, requests: 6 },
  analyze: { input: 25_000, output: 5_000, cacheWrite: 10_000, cacheRead: 40_000, requests: 5 },
  code: { input: 200_000, output: 140_000, cacheWrite: 60_000, cacheRead: 1_500_000, requests: 80 },
  design: { input: 60_000, output: 30_000, cacheWrite: 20_000, cacheRead: 200_000, requests: 20 },
  write: { input: 10_000, output: 2_500, requests: 1 },
  verify: { input: 50_000, output: 6_000, cacheWrite: 20_000, cacheRead: 120_000, requests: 10 },
  second_opinion: { input: 30_000, output: 4_000, requests: 1 },
  monitor: { input: 15_000, output: 3_000, cacheWrite: 10_000, cacheRead: 40_000, requests: 6 },
}
export const BUDGET_CENTS = { simple: 150, multi: 300, app: 1500, routineRun: 50 } as const
/** P24: por encima de esta estimación Nexo pide OK con la cifra aunque quepa en el tope del perfil (M2-g: una app de ~6 $ pregunta). */
export const BUDGET_ASK_ABOVE_CENTS = 300
/** P24: margen sobre lo estimado que el OK autoriza; pasado, nueva pregunta (criterio M2-g: real ≤ 1,3 × estimado). */
export const BUDGET_MARGIN = 1.3
/** Tope de una misión: el del perfil o, si se pidió OK, lo estimado con su margen. */
export function budgetCap(team: Pick<Team, 'estCents' | 'budgetCents' | 'needsBudgetOk'>) {
  return team.needsBudgetOk ? Math.ceil(team.estCents * BUDGET_MARGIN) : team.budgetCents
}
/** «5,89 $»: los precios de MODELS están en dólares. */
export function formatCents(cents: number) {
  return (Math.round(cents) / 100).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' $'
}

export function planTeam(goal: string, ctx: Omit<PolicyCtx, 'profile'> & { profile?: MissionProfile } = {}): Team {
  const p = ctx.profile ?? profileMission(goal)
  const c: PolicyCtx = { ...ctx, profile: p }
  // Direct path: a simple ask gets ONE thread. No plan, no separate verifier, no strong model.
  const direct = p.complexity === 1 && p.software === 'none' && !p.recurring && !p.action
  const T: ThreadSpec[] = direct ? [] : [{ id: 'plan', kind: 'plan', title: 'Entender y planificar' }]
  const alerts = p.recurring && (p.metrics || p.emailToSelf)
  let last = ['plan']
  const add = (t: ThreadSpec) => { T.push({ ...t, dependsOn: t.dependsOn ?? [...last] }); if (t.kind !== 'second_opinion') last = [t.id] }
  if (direct) T.push({ id: 'do', kind: p.web !== 'none' || p.readsMailbox || p.usesCalendar ? 'research' : 'write', title: 'Responder' })
  else if (p.software === 'app') {
    add({ id: 'plan2', kind: 'second_opinion', title: 'Segunda opinión del plan', reviews: 'plan' })
    if (p.design) add({ id: 'design', kind: 'design', title: 'Diseñar la experiencia' })
    add({ id: 'code', kind: 'code', title: 'Construir y probar', stakes: 'high' })
    add({ id: 'verify', kind: 'verify', title: 'Revisar la app de principio a fin', reviews: 'code' })
    add({ id: 'final2', kind: 'second_opinion', title: 'Segunda opinión del resultado', reviews: 'code' })
  } else if (p.software === 'script') {
    add({ id: 'code', kind: 'code', title: 'Escribir y probar' })
    add({ id: 'verify', kind: 'verify', title: 'Comprobar', reviews: 'code' })
  } else {
    if (p.metrics) add({ id: 'measure', kind: 'measure', title: 'Medir' })
    if (p.web === 'browse') add({ id: 'browse', kind: 'browse', title: 'Trabajar en la web', stakes: p.action ? 'high' : 'normal' })
    else if (p.web === 'search' && !p.metrics) add({ id: 'research', kind: 'research', title: 'Buscar y leer fuentes' })
    if (p.structuredData && !p.metrics) add({ id: 'extract', kind: 'extract', title: 'Extraer datos' })
    if (p.structuredData && (p.complexity >= 2 || p.recurring)) add({ id: 'analyze', kind: 'analyze', title: p.metrics ? 'Comparar con el histórico' : 'Analizar y comparar', stakes: alerts ? 'high' : 'normal' })
    add({ id: 'write', kind: 'write', title: p.emailToSelf ? 'Redactar el email' : 'Redactar la respuesta' })
    add({ id: 'verify', kind: 'verify', title: 'Comprobar restricciones y fuentes', reviews: 'write' })
  }
  const chosen: ModelChoice[] = []
  // A second opinion is optional: with no model of another family enabled, the thread is dropped.
  const viable = T.filter(t => t.kind !== 'second_opinion' || fallbackChain(t, c).length > 0)
  const threads = viable.map(t => {
    // The verifier is computed from the strongest executor it reviews.
    const strongest = [...chosen].sort((a, b) => MODELS[b.model].tier - MODELS[a.model].tier)[0] ?? pickModel({ ...t, kind: 'write' }, c)
    const choice = pickModel(t, c, t.kind === 'verify' ? strongest : undefined)
    if (MODE[t.kind] === 'loop' && t.kind !== 'verify' && t.kind !== 'plan') chosen.push(choice)
    const est = EST[t.kind]
    const toolCents = choice.tool ? costOf(choice.tool, { input: 2_000 * (est.searches ?? 0), output: 1_500 * (est.searches ?? 0), searches: est.searches }) : 0
    return { ...t, choice, est, estCents: round(costOf(choice.model, { ...est, searches: 0 }) + toolCents) }
  })
  const estCents = round(threads.reduce((s, t) => s + t.estCents, 0))
  let perRunCents: number | undefined
  if (p.recurring) {
    // A run does not re-plan: monitor + write + verify on the frozen plan, with the routine's stored state.
    const runP = { ...p, complexity: 1 as const }
    const mon = pickModel({ id: 'run', kind: 'monitor', title: '' }, { ...c, profile: runP })
    const wr = pickModel({ id: 'w', kind: 'write', title: '' }, { ...c, profile: runP })
    const ver = verifierFor(mon, c)
    perRunCents = round(costOf(mon.model, EST.monitor) + costOf(wr.model, EST.write) + costOf(ver.model, { input: 15_000, output: 2_000, cacheWrite: 8_000, cacheRead: 20_000, requests: 3 }))
  }
  const budgetCents = p.software === 'app' ? BUDGET_CENTS.app : p.complexity >= 2 ? BUDGET_CENTS.multi : BUDGET_CENTS.simple
  return { profile: p, threads, estCents, perRunCents, budgetCents, needsBudgetOk: estCents > budgetCents || estCents > BUDGET_ASK_ABOVE_CENTS }
}
const round = (n: number) => Math.round(n * 100) / 100

// ───────────────────────────── 3b · Champions (P26) ─────────────────────────────
// The eval suite compares candidates per role and writes evals/roles.json. pickModel takes it as `overrides`: the champion
// goes first and the role's priors stay behind it as fallback (an unavailable champion is simply skipped).

export type RoleChoice = { model: ModelId; effort?: Effort }
export type RoleOverrides = Partial<Record<ThreadKind, (ModelId | RoleChoice)[]>>
export type RolesFile = {
  version: 1
  measuredAt: string | null           // ISO date of the run that chose them; null = not measured yet (no overrides)
  source?: string                     // report it comes from
  roles: Partial<Record<ThreadKind, RoleChoice[]>>
  notes?: Partial<Record<ThreadKind, string>>
}
const KINDS = Object.keys(MODE) as ThreadKind[]
const EFFORTS: Effort[] = ['low', 'medium', 'high', 'xhigh']

/** Validates evals/roles.json. Anything unknown is an error: a wrong champion must never reach production silently. */
export function parseRoles(value: unknown): RolesFile {
  const fail = (why: string): never => { throw new Error('roles.json no válido: ' + why) }
  if (!value || typeof value !== 'object') fail('no es un objeto')
  const v = value as Record<string, unknown>
  if (v.version !== 1) fail('version')
  if (v.measuredAt !== null && (typeof v.measuredAt !== 'string' || Number.isNaN(Date.parse(v.measuredAt)))) fail('measuredAt')
  if (!v.roles || typeof v.roles !== 'object') fail('roles')
  const roles: RolesFile['roles'] = {}
  for (const [kind, list] of Object.entries(v.roles as Record<string, unknown>)) {
    if (!KINDS.includes(kind as ThreadKind)) fail('papel desconocido ' + kind)
    if (kind === 'verify') fail('el verificador no tiene campeón: lo calcula verifierFor')
    if (!Array.isArray(list) || list.length > 4) fail(kind + ': lista')
    roles[kind as ThreadKind] = (list as unknown[]).map(item => {
      const c = item as RoleChoice
      if (!c || !MODELS[c.model]) fail(kind + ': modelo desconocido')
      if (c.effort !== undefined && (!EFFORTS.includes(c.effort) || !MODELS[c.model].efforts.includes(c.effort))) fail(kind + ': esfuerzo ' + c.effort)
      if (MODE[kind as ThreadKind] === 'loop' && !MODELS[c.model].agentLoop) fail(kind + ': ' + c.model + ' no tiene bucle de agente')
      if (kind === 'second_opinion' && MODELS[c.model].family === 'claude') fail('la segunda opinión debe ser de otra familia')
      return { model: c.model, ...(c.effort ? { effort: c.effort } : {}) }
    })
  }
  return { version: 1, measuredAt: v.measuredAt as string | null, ...(typeof v.source === 'string' ? { source: v.source } : {}), roles,
    ...(v.notes && typeof v.notes === 'object' ? { notes: v.notes as RolesFile['notes'] } : {}) }
}

/** Overrides for pickModel. Unmeasured files give none; a trial (one eval arm) wins over the champions role by role. */
export function rolesOverrides(file?: RolesFile, trial?: RoleOverrides): RoleOverrides | undefined {
  const base = file?.measuredAt ? file.roles : {}
  const merged = { ...base, ...trial }
  return Object.keys(merged).length ? merged : undefined
}

// ───────────────────────────── 4b · Threads (P25) ─────────────────────────────
// One SDK session per thread, with its own model and effort. Consecutive threads of the same model resume that model's
// session (warm cache); a model change opens a new session with a written handoff (thinking blocks are bound to the model).
// Verification and second opinions are not phases: the verifier (P08) runs them with its own context.
// Single calls on a non-Claude model (extract with Hydrogen, write with Neon) fold into the previous phase.

export type TeamPhaseState = 'pending' | 'running' | 'done' | 'failed'
export type TeamPhase = {
  id: string; title: string; kinds: ThreadKind[]; model: ModelId; effort: Effort; why: string
  attempt: number; state: TeamPhaseState; sessionId?: string; costCents: number; handoff?: string
}
/** Resumption manifest: thread → session, model, attempt and state. Lives in the mission (event `team.updated`). */
export type TeamManifest = { version: 1; phases: TeamPhase[]; current: number; estCents: number }
export const HANDOFF_MAX = 4_000

export function teamManifest(team: Team): TeamManifest {
  const phases: TeamPhase[] = []
  let waiting: TeamThread[] = [] // non-Claude single calls before the first Claude phase: they join it
  for (const t of team.threads) {
    if (t.kind === 'verify' || t.kind === 'second_opinion' || t.kind === 'route') continue
    const m = MODELS[t.choice.model]
    if (!(m.family === 'claude' && m.agentLoop)) {
      const last = phases[phases.length - 1]
      if (last) { last.kinds.push(t.kind); last.title = (last.title + ' · ' + t.title).slice(0, 240) }
      else waiting.push(t)
      continue
    }
    phases.push({ id: t.id, title: [...waiting, t].map(w => w.title).join(' · ').slice(0, 240), kinds: [...waiting.map(w => w.kind), t.kind],
      model: t.choice.model, effort: m.efforts.includes(t.choice.effort) ? t.choice.effort : m.defaultEffort,
      why: t.choice.why.slice(0, 600), attempt: 0, state: 'pending', costCents: 0 })
    waiting = []
  }
  // Without any Claude phase there is no agent loop to run threads in: no team (the Runner works as before).
  if (phases.length) phases[0].state = 'running'
  return { version: 1, phases, current: 0, estCents: team.estCents }
}

/** Session to resume for a phase: the latest earlier phase on the same model, if it already has one. */
export function sessionFor(manifest: TeamManifest, index: number): string | undefined {
  const phase = manifest.phases[index]
  if (phase?.sessionId) return phase.sessionId
  for (let i = index - 1; i >= 0; i--) {
    const earlier = manifest.phases[i]
    if (earlier.model === phase?.model && earlier.sessionId) return earlier.sessionId
  }
  return undefined
}

// ───────────────────────────── 5 · Continue or new ─────────────────────────────

export type Candidate = {
  kind: 'mission' | 'routine'
  id: string
  goal: string
  title?: string                // only GENERATED titles (Haiku at creation). goal.slice(0,100) does not count.
  recentTurns: string[]         // last 3 user turns
  state: 'running' | 'waiting_user' | 'waiting_external' | 'scheduled' | 'paused' | 'done' | 'failed' | 'cancelled'
  lastUserTurnAt: number        // ms. NOT updatedAt: wakes and milestones must not refresh recency.
  continuable: boolean          // false: cancelled, Legacy store, open budget attention, archived
  projectId?: string
  pendingQuestion?: string      // open ask_user text, if any
  embedding?: number[]
}
// Routine-run missions (origin:'routine') are NOT candidates: the routine itself is.

export type MatchDecision =
  | { kind: 'continue'; id: string; score: number; why: string }
  | { kind: 'routine_edit'; id: string; score: number; why: string }
  | { kind: 'answer_pending'; id: string; why: string }
  | { kind: 'ask'; candidates: { id: string; kind: 'mission' | 'routine'; score: number }[]; why: string }
  | { kind: 'new'; contextFrom?: string; why: string }

const STOP = new Set(('a al algo algun alguna alguno algunos ahora ante antes aqui asi aun bajo bien cada como con contra cual cuales cuando de del desde donde dos el ella ellas ellos en entre era es esa ese eso esta este esto estos fue ha hace hacer hay la las le les lo los mas me mi mis muy nada ni no nos o otra otro para pero poco por porque que quiero quien se sea ser si sin sobre solo son su sus tambien te tengo ti todo tu tus un una uno unos unas y ya yo dame hazme haz puedes podrias necesito favor gracias vale ok busca buscar encuentra crea creame desarrolla disena escribe escribeme analiza dime mira revisa mejor anade quita cambia pon vez lugar nueva nuevo somos fuera fuese fueran fuesemos seria subimos bajamos cambiamos ponemos hacemos vamos queremos podemos').split(' '))
const SYN: Record<string, string> = { webapp: 'app', aplicacion: 'app', hostal: 'hotel', alojamiento: 'hotel', correo: 'email', mail: 'email', reporte: 'inform', performance: 'rendimiento' }

// Singular and plural meet in one form: drop a final «s», then a final «e» (informes/informe → inform, hoteles/hotel → hotel).
function stem(w: string) {
  if (/^\d/.test(w) || w.includes('.') || w.length <= 3) return w
  const s = w.replace(/s$/, '')
  return s.length > 3 ? s.replace(/e$/, '') : s
}
export function tokens(s: string): string[] {
  return fold(s).replace(/https?:\/\/([^/\s]+)\S*/g, ' $1 ').split(/[^a-z0-9.€]+/).map(w => w.replace(/^\.+|\.+$/g, ''))
    .filter(w => w.length > 1 && !STOP.has(w)).map(w => SYN[w] ?? w).map(stem).map(w => SYN[w] ?? w)
}
const topical = (s: string) => new Set(tokens(s).filter(w => !/^\d/.test(w))) // numbers change in a follow-up

// Strong cues refer back to something. Ordinary openers («ahora», «pero», «mejor», «añade»…) prove nothing alone.
const STRONG = /^(y\s|y$|en vez de|en lugar de|tambien|lo mismo|eso\b|esa\b|ese\b|esto\b|otra vez|repite|sigue|continua|vale,? (y|pero))|\b(esos|esas|estos|estas|de eso|lo mismo|lo anterior|la anterior|el anterior)\b/
// A short reply to an open question has no request of its own (P14 calibration: «Busca vuelos de Madrid a Oporto»
// is 3 content words but a new request, not an answer).
const REQUEST = /^(busca|buscame|encuentra|crea|creame|hazme|haz|dame|escribe|escribeme|explica|explicame|resume|resumeme|calcula|compara|traduce|planifica|recomienda|recomiendame|dime|prepara|organiza|programa|reserva|find|search|make|create|write|explain|book|nueva mision|otra cosa)\b/
const NEWCUE = /^(nueva mision|nuevo encargo|otra cosa|otro tema|aparte|cambiando de tema|empieza de cero|desde cero)\b/

export function entities(s: string): string[] {
  const out = new Set<string>()
  for (const d of s.match(/\b[a-z0-9-]+\.(?:es|com|org|net|io|dev|app)\b/gi) ?? []) out.add(fold(d))
  for (const r of s.match(/\b[\w.-]+\/[\w.-]+\b/g) ?? []) if (!/^\d+\/\d+$/.test(r) && !/^(ui|ux)\/(ui|ux)$/i.test(r)) out.add(fold(r))
  const words = s.split(/\s+/)
  words.forEach((w, i) => { const m = w.match(/^[«"'(¿¡]*([A-ZÁÉÍÓÚÑ][a-záéíóúñ]{2,})/); if (m && i > 0 && !/[.!?:]$/.test(words[i - 1])) out.add(fold(m[1])) })
  return [...out]
}

export const MATCH = { continueAt: 0.5, askAt: 0.25, margin: 0.12, halfLifeH: 24, shortcutWindowH: 6, strongAskWindowH: 1 } as const

export function scoreCandidate(input: string, m: Candidate, now: number, inputEmbedding?: number[]) {
  const a = topical(input)
  const body = [m.goal, ...m.recentTurns].join(' ') + ' ' + (m.title ?? '')
  const b = topical(body)
  const lexical = a.size ? [...a].filter(w => b.has(w)).length / Math.min(a.size, 8) : 0
  const tt = m.title ? [...topical(m.title)] : []
  const th = tt.filter(w => a.has(w)).length
  const title = tt.length >= 2 && th >= 2 ? th / tt.length : 0   // one shared word (a city) does not name a mission
  // Entities of the mission come from its goal, turns and title (a title's first word is not a name).
  const ei = entities(input), eb = [...new Set([...entities([m.goal, ...m.recentTurns].join(' ')), ...(m.title ? entities(m.title) : [])])]
  const entityHit = ei.filter(e => eb.includes(e)).length
  // The input names places/sites/repos and none is in this mission, which has its own: another subject. Also when
  // both sides name something the other lacks (Madrid→Oporto against Madrid→Lisboa): a shared origin is not the subject.
  const conflict = ei.some(e => !eb.includes(e)) && eb.some(e => !ei.includes(e) && !fold(input).includes(e))
  const mismatch = ei.length > 0 && eb.length > 0 && (entityHit === 0 || conflict)
  const semantic = inputEmbedding && m.embedding ? Math.max(0, Math.min(1, (cosine(inputEmbedding, m.embedding) - 0.45) / 0.4)) : undefined
  // Two or more shared content words name the subject even when the input adds details of its own.
  const shared = [...a].filter(w => b.has(w)).length
  const subject = shared >= 2 ? Math.min(0.8, 0.55 + 0.1 * (shared - 2)) : 0
  let topic = Math.max(lexical, subject, 0.9 * title, semantic ?? 0)
  // Schedule vocabulary («a las 7», «cada lunes», «pausa») points at a routine, if the input also names its subject.
  const schedule = m.kind === 'routine' && topic > 0 && /\b(hora|a las \d|cada |diari|semanal|pausa|deja de|reanuda|frecuencia|stop|pause|every|daily|weekly|at \d|atura|setmanal|les \d)/.test(fold(input))
  if (schedule) topic = Math.min(1, topic + 0.3)
  if (mismatch) topic *= 0.3
  const ageH = Math.max(0, (now - m.lastUserTurnAt) / 3_600_000)
  // A routine lives on: its age says nothing about whether the user means it.
  const recency = m.kind === 'routine' ? 1 : Math.pow(0.5, ageH / MATCH.halfLifeH)
  // Recency multiplies topical evidence; it never creates a match on its own.
  const score = Math.min(1, topic * (0.75 + 0.25 * recency) + (entityHit > 0 && topic > 0 ? 0.1 : 0))
  return { score, parts: { lexical, title, entityHit, mismatch, recency, ageH, schedule, ...(semantic !== undefined ? { semantic } : {}) } }
}

export function matchMission(input: string, all: Candidate[], now: number, inputEmbedding?: number[]): MatchDecision {
  const text = input.trim(), f = fold(text)
  if (NEWCUE.test(f)) return { kind: 'new', why: 'The user asks for something new explicitly.' }
  if (!all.length) return { kind: 'new', why: 'Nothing to continue.' }
  const own = topical(text)
  const strong = STRONG.test(f)
  const ranked = all.map(m => ({ m, ...scoreCandidate(text, m, now, inputEmbedding) })).sort((x, y) => y.score - x.score)
  const finish = (m: Candidate, score: number, why: string): MatchDecision =>
    m.kind === 'routine' ? { kind: 'routine_edit', id: m.id, score: round(score), why }
      : !m.continuable ? { kind: 'new', contextFrom: m.id, why: 'Same subject, but that mission cannot take more turns: new mission with its context.' }
        : { kind: 'continue', id: m.id, score: round(score), why }

  // An open question waiting for the user: a short bare reply, or one that overlaps the question, answers it.
  const waiting = all.filter(m => m.pendingQuestion && m.continuable)
  if (waiting.length === 1 && !strong) {
    const q = topical(waiting[0].pendingQuestion!)
    const overlap = own.size ? [...own].filter(w => q.has(w)).length / own.size : 0
    const bare = text.split(/\s+/).length <= 4 && !REQUEST.test(f) && !/https?:\/\//.test(f) && !entities(text).some(e => !q.has(e))
    if ((bare && ranked[0].score < MATCH.askAt) || (overlap >= 0.34 && !REQUEST.test(f)))
      return { kind: 'answer_pending', id: waiting[0].id, why: 'Answers the question this mission is waiting on.' }
  }

  // Short follow-up («y si somos 4?») goes to the last mission the USER touched, but only with a topical tie to it
  // or with no subject of its own at all. Otherwise it is scored like any other input.
  const recent = all.filter(m => m.kind === 'mission').sort((x, y) => y.lastUserTurnAt - x.lastUserTurnAt)[0]
  if (strong && recent) {
    const recentH = (now - recent.lastUserTurnAt) / 3_600_000
    const r = ranked.find(x => x.m.id === recent.id)!
    const tie = r.parts.lexical > 0 || own.size === 0
    const elsewhere = ranked.some(x => x.m.id !== recent.id && x.score >= MATCH.continueAt)
    if (recentH <= MATCH.shortcutWindowH && tie && !r.parts.mismatch && !elsewhere) return finish(recent, Math.max(r.score, MATCH.continueAt), 'Short follow-up to the last mission.')
    if (recentH <= MATCH.strongAskWindowH && !tie && !elsewhere)
      return { kind: 'ask', why: 'Sounds like a follow-up but names another subject.', candidates: [{ id: recent.id, kind: recent.kind, score: round(r.score) }] }
  }

  const [top, second] = ranked
  const margin = top.score - (second?.score ?? 0)
  // Schedule words plus the routine's subject are evidence enough to change THAT routine.
  const evidence = top.parts.title >= 0.5 || top.parts.lexical >= 0.5 || (top.parts.semantic ?? 0) >= 0.7 || top.parts.schedule
  if (top.score >= MATCH.continueAt && margin >= MATCH.margin && evidence && !top.parts.mismatch) return finish(top.m, top.score, 'Same subject.')
  // Asking only makes sense about missions that can take the message.
  const askable = ranked.filter(r => r.score >= MATCH.askAt && (r.m.kind === 'routine' || r.m.continuable))
  if (top.score >= MATCH.askAt && !top.m.continuable && top.m.kind === 'mission' && !askable.length)
    return { kind: 'new', contextFrom: top.m.id, why: 'Close to a mission that cannot take more turns: new mission with its context.' }
  if (askable.length) return { kind: 'ask', why: 'Could be a continuation; better to ask than to mix missions.',
    candidates: askable.slice(0, 2).map(r => ({ id: r.m.id, kind: r.m.kind, score: round(r.score) })) }
  return { kind: 'new', why: 'No open mission is about this.' }
}

function cosine(a: number[], b: number[]) {
  let dot = 0, na = 0, nb = 0
  for (let i = 0; i < Math.min(a.length, b.length); i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i] }
  return na && nb ? dot / Math.sqrt(na * nb) : 0
}

// ───────────────────────────── 4c · Team on screen and quality (P27) ─────────────────────────────
// Ajustes › Calidad replaces «Calidad» + «Modelo y proveedor». The only place a model name is shown is Ver progreso › Equipo.

export type TeamQuality = 'auto' | 'maxima' | 'ahorro'
export const TEAM_QUALITY: Record<TeamQuality, { label: string; about: string; ctx: Pick<PolicyCtx, 'ceiling' | 'floor'> }> = {
  auto: { label: 'Automática', about: 'Recomendada: cada parte del encargo con el modelo que mejor la hace.', ctx: {} },
  maxima: { label: 'Máxima siempre', about: 'Los hilos de razonamiento usan como mínimo Opus 5.5.', ctx: { floor: 3 } },
  ahorro: { label: 'Ahorro', about: 'Los ejecutores no pasan de Sonnet 5.5. El verificador no se abarata.', ctx: { ceiling: 2 } },
}

/** Model of the mission's own session (the single thread when there is no team): the executor `pickModel` gives for `code`. */
export function missionModelFor(quality: TeamQuality, goal: string, available?: ModelId[]): ModelId {
  const claude = available?.filter(m => MODELS[m].family === 'claude' && MODELS[m].agentLoop)
  try { return pickModel({ id: 'mission', kind: 'code', title: 'Misión' }, { profile: profileMission(goal), available: claude?.length ? claude : undefined, ...TEAM_QUALITY[quality].ctx }).model }
  catch { return 'claude-opus-5-5' }
}

export type TeamRowState = 'pendiente' | 'en curso' | 'hecho' | 'no completado'
export type TeamRow = { id: string; title: string; model: string; search: boolean; state: TeamRowState; costCents: number; notes: string[] }
export type TeamView = { rows: TeamRow[]; byModel: { model: string; calls: number; costCents: number }[]; totalCents: number }
const ROW_STATE: Record<TeamPhaseState, TeamRowState> = { pending: 'pendiente', running: 'en curso', done: 'hecho', failed: 'no completado' }

/**
 * What «Equipo» shows: one row per thread (human name, model, state, cost) and the cost per model from the receipts (P03).
 * Notes: escalation («Lo reviso con Opus 5.5…»), availability fallback, and the ideal model when it does not exist here.
 * `receipts` are keyed by model id with cost in microcents. Without a team, one row: the mission with its own model.
 */
export function teamView(goal: string, team: TeamManifest | undefined, o: {
  receipts?: Record<string, { calls: number; costMicroCents: number }>; quality?: TeamQuality; available?: ModelId[]
  missionModel?: string; missionState?: TeamPhaseState } = {}): TeamView {
  const { receipts = {}, quality = 'auto', available } = o
  const profile = profileMission(goal)
  const label = (m: string) => MODELS[m as ModelId]?.label ?? m
  const rows: TeamRow[] = (team?.phases ?? []).map(p => {
    const notes: string[] = []
    if (p.attempt > 0) notes.push(ROUTER_COPY.escalated(label(p.model)))
    const reserve = /reserva: ([^·]+?) → ([^·]+)$/.exec(p.why)
    if (reserve) notes.push(`${reserve[1].trim()} estaba saturado: ${reserve[2].trim()}`)
    if (p.attempt === 0 && !reserve) {
      let ideal: ModelId | undefined
      try { ideal = pickModel({ id: p.id, kind: p.kinds[0], title: p.title }, { profile, ...TEAM_QUALITY[quality].ctx }).model } catch { /* sin modelo */ }
      if (ideal && ideal !== p.model && available && !available.includes(ideal)) notes.push(`${label(ideal)} no está disponible aquí: ${label(p.model)}`)
    }
    return { id: p.id, title: p.title, model: label(p.model), search: p.kinds.includes('research'), state: ROW_STATE[p.state], costCents: p.costCents, notes }
  })
  if (!rows.length && o.missionModel && MODELS[o.missionModel as ModelId])
    rows.push({ id: 'mision', title: 'Encargo', model: label(o.missionModel), search: profile.web !== 'none', state: ROW_STATE[o.missionState ?? 'running'],
      costCents: Math.round((receipts[o.missionModel]?.costMicroCents ?? 0) / 10_000) / 100, notes: [] })
  const byModel = Object.entries(receipts).filter(([, r]) => r.calls > 0)
    .map(([m, r]) => ({ model: label(m), calls: r.calls, costCents: Math.round(r.costMicroCents / 10_000) / 100 }))
    .sort((a, b) => b.costCents - a.costCents)
  return { rows, byModel, totalCents: Math.round(byModel.reduce((sum, r) => sum + r.costCents, 0) * 100) / 100 }
}

// ───────────────────────────── 6 · Events and copy ─────────────────────────────

// No raw user text in events: a hash and the decision. Per-call records feed «Equipo» and the cost panel.
export type RouterEvent =
  | { type: 'router.match'; inputHash: string; decision: MatchDecision; undone?: boolean }
  | { type: 'router.team'; missionId: string; team: Team }
  | { type: 'router.escalate'; missionId: string; threadId: string; from: ModelChoice; to: ModelChoice; reason: string }
  | { type: 'model.call'; missionId: string; threadId: string; model: ModelId; effort: Effort; usage: Usage; cents: number; ms: number; stop: string; retries: number }

// No timers anywhere: the chip stays until the next user action; the doubt sheet waits for a choice.
export const ROUTER_COPY = {
  continue: (title: string) => `Sigo en «${title}»`,
  routineEdit: (title: string) => `Cambio la rutina «${title}»`,
  undo: 'Es otra cosa',
  ask: '¿Lo añado a algo que ya tienes?',
  askNew: 'Nueva misión',
  teamTitle: 'Equipo',
  escalated: (label: string) => `Lo reviso con ${label} para asegurar el resultado`,
  budgetOk: (eur: string) => `Esto costará unos ${eur}. ¿Sigo?`,
} as const
