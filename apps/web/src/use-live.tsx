import { useEffect,useLayoutEffect,useRef,useState,type FormEvent,type KeyboardEvent } from 'react'
import { usePage } from './app-shell'
import { ownerAccessEvent,post } from './client'
import { missionAttention,sumAttentionCount } from './live-attention'
import type { Agenda,Rule } from './live-automations'
import type { ClaudeStatus } from './live-claude'
import { LiveMissionList } from './live-mission-list'
import { LiveSidebar } from './live-sidebar'
import type { Item,Mission,ModelCatalog } from './mission-types'
import { activeNodes,formats,running } from './mission-utils'
import { extractHtmlDocument } from './web-preview'

import { useWorkspaceQueries } from './use-workspace-queries'

export function useLive(ownerAccess?: boolean) {
  const missionView = useRef<HTMLElement>(null)
  const composer = useRef<HTMLFormElement>(null)
  const { page, navigate, missionId: routeMissionId } = usePage()
  const [items, setItems] = useState<Item[]>([])
  const [attentionDetails, setAttentionDetails] = useState<Record<string, Mission>>({})
  const [selected, setSelected] = useState(routeMissionId ?? '')
  const [mission, setMission] = useState<Mission>()
  const [child, setChild] = useState('')
  const [mobileLayout, setMobileLayout] = useState(() => window.matchMedia('(max-width: 767px)').matches)
  const [claude, setClaude] = useState<ClaudeStatus>({ state: 'disconnected', available: false, restricted: ownerAccess === false })
  const [restricted, setRestricted] = useState(ownerAccess === false)
  const [models, setModels] = useState<ModelCatalog>()
  const [selectedModel, setSelectedModel] = useState(() => {
    try { return window.localStorage.getItem('nexo.defaultModel') ?? '' } catch { return '' }
  })
  const [rules, setRules] = useState<Rule[]>([])
  const [agenda, setAgenda] = useState<Agenda>({ next: [], recent: [], pendingEmail: [] })
  const [browserAvailable, setBrowserAvailable] = useState(false)
  const [canvasAvailable, setCanvasAvailable] = useState(false)
  const [goal, setGoal] = useState('')
  const [format, setFormat] = useState<(typeof formats)[number] | ''>('')
  const [automationGoal, setAutomationGoal] = useState('')
  const [question, setQuestion] = useState('')
  const [recipe, setRecipe] = useState('')
  const [project, setProject] = useState<Mission['project']>()
  const [browserUrl, setBrowserUrl] = useState('')
  const [fallback, setFallback] = useState('')
  const [more, setMore] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [ownerAuthRequired, setOwnerAuthRequired] = useState(ownerAccess === false)
  const attentionIds = items.filter(item => item.pending > 0 || item.blocked).map(item => item.id).join(',')
  const refresh = useWorkspaceQueries({ selected, attentionIds, restricted, setItems, setModels, setClaude, setRules, setAgenda, setBrowserAvailable, setCanvasAvailable, setMission, setAttentionDetails, setError })
  useEffect(() => { if (page === 'mision') setSelected(routeMissionId ?? '') }, [routeMissionId, page])
  useLayoutEffect(() => {
    const view = missionView.current
    const form = composer.current
    if (!view || !form) return
    const measure = () => view.style.setProperty('--nx-composer-height', `${form.getBoundingClientRect().height}px`)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(form)
    return () => observer.disconnect()
  }, [page, mission?.id, child])
  useEffect(() => { setRestricted(ownerAccess === false) }, [ownerAccess])
  useEffect(() => {
    const requireOwner = () => setOwnerAuthRequired(true)
    window.addEventListener(ownerAccessEvent, requireOwner)
    if (ownerAccess === false) requireOwner()
    return () => window.removeEventListener(ownerAccessEvent, requireOwner)
  }, [ownerAccess])
  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)')
    const update = () => setMobileLayout(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  useEffect(() => {
    if (!models) return
    if (!selectedModel || !models.models.some(model => model.id === selectedModel && model.available)) setSelectedModel(models.default)
  }, [models, selectedModel])
  useEffect(() => {
    try {
      if (selectedModel) window.localStorage.setItem('nexo.defaultModel', selectedModel)
    } catch { return }
  }, [selectedModel])
  function startNew() {
    setSelected(''); setMission(undefined); setChild(''); setGoal(''); setQuestion(''); setProject(undefined); setError('')
    navigate('inicio')
    requestAnimationFrame(() => document.getElementById('goal')?.focus())
  }
  async function openMission(id: string) {
    setSelected(id); setMission(undefined); setChild(''); setQuestion(''); navigate('mision', id)
  }
  function openChild(id: string) { setChild(id); navigate('mision', selected) }
  async function perform(action: () => Promise<void>) {
    setBusy(true); setError('')
    try { await action(); await refresh() }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'No se pudo completar la operación.') }
    finally { setBusy(false) }
  }
  function launch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const formatInstruction: Record<(typeof formats)[number], string> = {
      Texto: '',
      Tabla: 'Entrega el resultado en una tabla Markdown completa.',
      Gráfico: 'Incluye un gráfico de datos claro en el resultado.',
      Misión: 'Organiza el trabajo en pasos concretos y entrega un resultado completo.',
      Diseño: 'Prepara un diseño claro y una vista previa visual del resultado.',
      Web: 'Entrega una web estática completa y comprobable.',
    }
    const objective = [format ? formatInstruction[format] : '', goal.trim()].filter(Boolean).join('\n\n')
    if (!objective || busy || !selectedModel) return
    void perform(async () => {
      const next = await post<Mission>('missions', {
        goal: objective, model: selectedModel,
        ...(format === 'Web' || project ? { project: 'web' as const } : {}),
        ...(recipe ? { recipe } : {}),
        ...(browserUrl.trim() && browserAvailable && selectedModel !== 'claude' ? { browserUrl: browserUrl.trim() } : {}),
        ...(selectedModel === 'claude' ? { execution: { provider: 'claude', ...(fallback ? { fallbackCents: Number(fallback) } : {}) } } : {}),
      }, { 'Idempotency-Key': crypto.randomUUID() })
      setSelected(next.id); setMission(next); setChild(''); setGoal(''); setProject(undefined); navigate('mision', next.id)
    })
  }
  function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const text = question.trim()
    if (!text || !mission) return
    void perform(async () => {
      setMission(await post<Mission>('missions/' + mission.id + '/chat', { text }))
      setQuestion('')
    })
  }
  function sendKey(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      event.currentTarget.form?.requestSubmit()
    }
  }
  function resolve(decision: Mission['decisions'][number], choice: 'approve' | 'reject') {
    void perform(async () => {
      const [missionId, step] = decision.id.split('.')
      setMission(await post<Mission>('decisions/' + decision.id + '/resolve', { version: decision.version, choice }))
      if (missionId !== mission?.id || !step) return
    })
  }
  function resolveAttention(detail: Mission, decision: Mission['decisions'][number], choice: 'approve' | 'reject') {
    void perform(async () => {
      const next = await post<Mission>('decisions/' + decision.id + '/resolve', { version: decision.version, choice })
      setAttentionDetails(current => ({ ...current, [detail.id]: next }))
      setItems(current => current.map(item => item.id === detail.id ? { ...item, state: next.state, ...missionAttention(next) } : item))
    })
  }
  function resolveEmail(id: string, choice: 'approve' | 'reject') {
    void perform(async () => { await post('agenda/' + id + '/email', { choice }) })
  }
  const pending = items.filter(item => item.pending > 0 || item.blocked)
  const attentionCount = sumAttentionCount(items, agenda.pendingEmail.length)
  const activeItems = items.filter(item => running(item.state))
  const availableModels = models?.models.filter(model => model.available) ?? []
  const modelPlaceholder = ownerAuthRequired ? 'Identidad requerida' : models ? 'No hay modelos disponibles' : 'Cargando modelos…'
  const selectedModelInfo = models?.models.find(model => model.id === selectedModel)
  const nodes = activeNodes(mission)
  const completedNodes = nodes.filter(node => mission?.steps[node.id]?.state === 'done').length
  const progress = nodes.length ? Math.round(completedNodes / nodes.length * 100) : 0
  const selectedNode = nodes.find(node => node.id === child)
  const output = mission?.result ?? (mission ? Object.values(mission.steps).flatMap(step => step.output ? [step.output] : []).at(-1) : undefined)
  const chatHtml = mission?.chat.slice().reverse().filter(message => message.role === 'assistant')
    .map(message => extractHtmlDocument(message.text)).find((html): html is string => !!html)
  const outputHtml = (output ? extractHtmlDocument(output) : undefined) ?? chatHtml
  const missionOpen = page === 'mision' && !!selected
  const sidebar = <LiveSidebar page={page} navigate={navigate} items={items} startNew={startNew} claude={claude}
    attentionCount={attentionCount} automationCount={rules.length} missionOpen={missionOpen} />
  const missionList = missionOpen && <LiveMissionList items={items} selected={selected} mission={mission} child={child}
    openMission={id => void openMission(id)} openChild={openChild} />
  return { missionView, composer, page, navigate, items, setItems, attentionDetails, setAttentionDetails, selected, setSelected, mission, setMission, setChild, mobileLayout, claude, setClaude, restricted, models, selectedModel, setSelectedModel, rules, agenda, browserAvailable, canvasAvailable, goal, setGoal, format, setFormat, automationGoal, setAutomationGoal, question, setQuestion, recipe, setRecipe, project, setProject, browserUrl, setBrowserUrl, fallback, setFallback, more, setMore, busy, error, ownerAuthRequired, startNew, openMission, openChild, perform, launch, send, sendKey, resolve, resolveAttention, resolveEmail, pending, attentionCount, activeItems, availableModels, modelPlaceholder, selectedModelInfo, nodes, completedNodes, progress, selectedNode, output, outputHtml, missionOpen, sidebar, missionList }
}
