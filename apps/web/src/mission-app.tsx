import { ArrowRight,ArrowUp,ChevronDown } from 'lucide-react'
import { AppShell } from './app-shell'
import { AttentionDescription } from './attention-description'
import { missionBlockMessage } from './brisa/mission-message'
import { ownerAccessMessage,post,request } from './client'
import { copy } from './copy/es'
import { Glyph } from './glyph'
import { HomeGreeting } from './home-greeting'
import { attentionCardSummary,attentionCardTitle,missionAttention,type AttentionCardKind } from './live-attention'
import { LiveAutomations,LiveRuns } from './live-automations'
import { LiveBrowser } from './live-browser'
import { LiveCanvas } from './live-canvas'
import { LiveClaude } from './live-claude'
import { LivePageHeader } from './live-page-header'
import { LiveProject } from './live-project'
import { LocalAgenda } from './local-agenda'
import { missionTitle } from './mission-title'
import type { Mission } from './mission-types'
import { currentOutput,formats,missionStatus,risks,running,starters,statusClass,stepState,subagentStatus } from './mission-utils'
import { OrbGlyph } from './orb-glyph'
import { removeHtmlDocumentFence } from './web-preview'
import { HtmlPreview } from './web-preview-view'

import { useLive } from './use-live'

export function Live({ ownerAccess }: { ownerAccess?: boolean }) {
  const { missionView, composer, page, navigate, items, setItems, attentionDetails, setAttentionDetails, selected, setSelected, mission, setMission, setChild, mobileLayout, claude, setClaude, restricted, models, selectedModel, setSelectedModel, rules, agenda, browserAvailable, canvasAvailable, goal, setGoal, format, setFormat, automationGoal, setAutomationGoal, question, setQuestion, recipe, setRecipe, project, setProject, browserUrl, setBrowserUrl, fallback, setFallback, more, setMore, busy, error, ownerAuthRequired, startNew, openMission, openChild, perform, launch, send, sendKey, resolve, resolveAttention, resolveEmail, pending, attentionCount, activeItems, availableModels, modelPlaceholder, selectedModelInfo, nodes, completedNodes, progress, selectedNode, output, outputHtml, missionOpen, sidebar, missionList } = useLive(ownerAccess)
  return <AppShell page={page} navigate={navigate} pending={attentionCount} startNew={startNew} liveSidebar={sidebar}
    missionList={missionList} missionOpen={missionOpen} tools={selectedNode ? <span className="nx-top-context">Subagente</span> : undefined}>
    {error && error !== ownerAccessMessage && <p className="callout" role="alert">{error}</p>}
    {ownerAuthRequired && <p className="callout" role="alert">{ownerAccessMessage}</p>}
    {page === 'inicio' && <div className="nx-home">
      <div className="nx-home-main">
        <HomeGreeting pending={attentionCount} runningCount={activeItems.length} />
        <form className="nx-composer" onSubmit={launch}>
          <label htmlFor="goal" className="sr-only">¿Qué quieres conseguir?</label>
          <textarea id="goal" rows={1} maxLength={!format || format === 'Texto' ? 900 : 780} value={goal} onChange={event => setGoal(event.target.value)}
            onKeyDown={sendKey} placeholder={mobileLayout ? '¿Qué quieres conseguir?' : 'Pregunta, pide un diseño o encarga una web…'} required />
          <div className="nx-composer-footer">
            <label className="nx-model-inline">Modelo<select aria-label="Modelo" value={selectedModel} onChange={event => setSelectedModel(event.target.value)}>
              {!availableModels.length && <option value={selectedModel}>{modelPlaceholder}</option>}
              {availableModels.map(model => <option key={model.id} value={model.id}>{model.label}</option>)}
            </select></label>
            <button type="submit" className="button primary nx-send" disabled={busy || !goal.trim() || !selectedModel || !selectedModelInfo?.available}>
              Iniciar misión <span className="nx-send-label" aria-hidden="true">↵</span><ArrowUp className="nx-send-mobile" size={17} aria-hidden="true" />
            </button>
          </div>
        </form>
        <div className="nx-extra-controls">
          <div className="nx-options" id="nx-extra-options" hidden={!more}>
            <label className="nx-model-mobile">Modelo<select aria-label="Modelo" value={selectedModel} onChange={event => setSelectedModel(event.target.value)}>
              {!availableModels.length && <option value={selectedModel}>{modelPlaceholder}</option>}
              {availableModels.map(model => <option key={model.id} value={model.id}>{model.label}</option>)}
            </select></label>
            <label>Receta<select value={recipe} onChange={event => setRecipe(event.target.value)}>
              <option value="">Sin receta</option><option value="review-brief">Revisar un informe</option>
            </select></label>
            {browserAvailable && <label>URL del operador (opcional)<input type="url" maxLength={800} value={browserUrl} onChange={event => setBrowserUrl(event.target.value)} placeholder="https://…" /></label>}
            {selectedModel === 'claude' && <label>Límite de respaldo Gemini (¢ USD)<input type="number" min={10} max={10000} step={10} value={fallback} onChange={event => setFallback(event.target.value)} placeholder="Sin respaldo" /></label>}
          </div>
        </div>
        <div className="nx-format-row">
          <div className="nx-format-chips" role="group" aria-label="Formato de la misión">
            <span className="nx-format-label">Prueba un tipo de resultado</span>
            {formats.filter(value => value !== 'Diseño' || canvasAvailable).map(value =>
              <button type="button" key={value} aria-pressed={format === value} onClick={() => { setFormat(value); setProject(value === 'Web' ? 'web' : undefined) }}>{value}</button>)}
          </div>
          <button type="button" className="nx-more nx-more-mobile" aria-expanded={more} aria-controls="nx-extra-options" onClick={() => setMore(value => !value)}>
            <ChevronDown size={14} aria-hidden="true" /> Más opciones
          </button>
        </div>
        <div className="nx-suggestions" aria-label="Ideas para empezar">
          {starters.filter(starter => !starter.automation).slice(0, 3).map(starter => <button type="button" key={starter.label} onClick={() => {
            if (starter.automation) { setAutomationGoal(starter.goal); navigate('automatizaciones'); return }
            setFormat(starter.project ? 'Web' : 'Texto'); setGoal(starter.goal); setProject(starter.project)
            requestAnimationFrame(() => document.getElementById('goal')?.focus())
          }}>{starter.label}</button>)}
        </div>
        {claude.state !== 'connected' && <section className="nx-setup-banner" aria-label="Configura tu asistente">
          <OrbGlyph />
          <div><h2>Deja listo tu asistente</h2><p>Conecta Claude para usarlo en tus misiones.</p></div>
          <button type="button" className="button primary" onClick={() => navigate('ajustes')}>Configurar mi asistente</button>
        </section>}
        <div className="nx-home-stats" aria-label="Resumen de agenda">
          <a className={attentionCount ? 'is-amber' : ''} href="/atencion" onClick={event => { event.preventDefault(); (() => navigate('atencion'))() }}><span>Necesita tu atención</span><strong>{attentionCount}</strong></a>
          <a href="/automatizaciones" onClick={event => { event.preventDefault(); (() => navigate('automatizaciones'))() }}><span>Programadas</span><strong>{agenda.next.length}</strong></a>
        </div>
        <section className="nx-home-recent" aria-labelledby="nx-recent-title">
          <header><h2 id="nx-recent-title">Misiones recientes</h2><a href="/mision" onClick={event => { event.preventDefault(); (() => navigate('mision'))() }}>Ver todas · {items.length}</a></header>
          {items.length ? <div className="nx-home-cards">{items.slice(0, 5).map(item => <button className="nx-home-card" key={item.id} onClick={() => void openMission(item.id)}>
            <span className="eyebrow">Misión con agentes</span><span className={'nx-status-pill ' + statusClass(item.state)}>{item.pending ? 'Te necesita' : missionStatus(item)}</span>
            <strong>{missionTitle(item.goal)}</strong><small>{running(item.state) ? 'Responde en línea' : item.createdAt ? new Date(item.createdAt).toLocaleDateString('es-ES') : 'Resultado listo'}</small>
          </button>)}</div> : <p className="nx-empty">Tus misiones aparecerán aquí.</p>}
        </section>
      </div>
      <LocalAgenda pending={attentionCount} runningCount={activeItems.length} missionCount={items.length} agenda={agenda} rules={rules} navigate={navigate} />
    </div>}
    {page === 'mision' && !selected && <section className="nx-list-page">
      <LivePageHeader eyebrow="MISIONES" title="Misiones" subtitle="Sigue el estado de tus encargos y sus resultados." />
      <div className="nx-list-stats"><span>{items.length} misiones</span><span>{activeItems.length} en curso</span></div>
      {items.length ? items.map(item => <button className="nx-list-mission" key={item.id} onClick={() => void openMission(item.id)}>
        <span className={'nx-dot ' + (running(item.state) ? 'is-active' : statusClass(item.state))} aria-hidden="true" />
        <span><strong>{missionTitle(item.goal)}</strong><small>{item.pending ? 'Necesita tu atención' : missionStatus(item)}</small></span>
        <ArrowRight size={17} aria-hidden="true" />
      </button>) : <p className="nx-empty">Todavía no hay misiones.</p>}
    </section>}
    {page === 'mision' && selected && <section className="nx-mission-view" ref={missionView}>
      {!mission && <p role="status">Abriendo misión…</p>}
      {mission && selectedNode && <div className="nx-subagent-view">
        <nav aria-label="Ruta de navegación" className="nx-breadcrumb"><button onClick={() => setChild('')}>Misión</button><span aria-hidden="true">›</span><span>Subagente</span></nav>
        <header className="nx-subagent-heading"><span className={'nx-dot ' + statusClass(stepState(selectedNode, mission))} aria-hidden="true" /><div><h1>{selectedNode.title}</h1><p>{subagentStatus(selectedNode, mission)}</p></div><span className="badge nx-status">{subagentStatus(selectedNode, mission)}</span></header>
        <article className="nx-chat-message nx-user-message"><span>Instrucción</span><p>{selectedNode.instruction}</p></article>
        <article className="nx-chat-message nx-agent-message"><span>Respuesta del subagente</span>
          <p className="live-text">{currentOutput(selectedNode, mission) || (running(mission.state) ? 'El subagente está preparando su respuesta…' : 'Este subagente no produjo una respuesta.')}</p>
        </article>
        <button className="button secondary" onClick={() => setChild('')}>Volver a la misión</button>
      </div>}
      {mission && !selectedNode && <>
        <header className="nx-mission-heading">
          <button className="nx-mission-back" aria-label="Volver a Misiones" onClick={() => { setSelected(''); setChild(''); navigate('mision') }}>‹</button>
          <OrbGlyph /><div><span className="eyebrow">MISIÓN</span><h1>{missionTitle(mission.goal)}</h1><p>Respuesta en línea</p></div>
          <span className={'nx-status-pill ' + statusClass(mission.state)}>{missionStatus(mission)}</span>
        </header>
        {mission.retrying && <p className="nx-retry-message" role="status">{copy.workingActivity}</p>}
        {mission.block?.kind === 'browser-login' ? <section className="surface stack" aria-label="Acceso al sitio"><h2>{mission.block.message}</h2>
          <p>El acceso seguro aún no está disponible. No escribas tu contraseña ni tus códigos en el chat.</p></section>
          : mission.block && <section className="surface stack" aria-label="La misión necesita tu atención"><h2>La misión necesita tu atención</h2><p>{missionBlockMessage(mission.block)}</p>
          <button className="button primary" disabled={busy} onClick={() => void perform(async () => setMission(await post<Mission>('missions/' + mission.id + '/retry', {})))}>Reanudar misión</button></section>}
        {mission.projectBuild && !restricted && <LiveProject key={mission.projectBuild.digest} id={mission.id} digest={mission.projectBuild.digest} updated={mission.events.length} request={request} />}
        {canvasAvailable && !restricted && <LiveCanvas id={mission.id} request={request} post={post} completed={mission.state === 'completed'} project={mission.project === 'web'} />}
        {mission.browserUrl && !restricted && browserAvailable && <LiveBrowser key={mission.id} id={mission.id} post={post} active={mission.block?.kind !== 'browser-login' && running(mission.state)} />}
        {mission.decisions.filter(decision => !decision.choice).map(decision => {
          if (decision.question) return <section className="nx-decision" key={decision.id}>
            <h2>{decision.question}</h2><p>Responde en el chat para continuar.</p>
          </section>
          const node = nodes.find(item => item.id === decision.stepId)
          return <section className="nx-decision" key={decision.id}><span className="eyebrow">Necesita tu atención</span><h2>{node?.title ?? 'Aprobación pendiente'}</h2>
            <p>{node?.instruction}</p><small>Motivo: {node?.risks.map(risk => risks[risk]).join(', ') || 'Acción pendiente'}</small>
            <div className="card-top"><button className="button primary" disabled={busy} onClick={() => resolve(decision, 'approve')}>Aprobar</button>
              <button className="button secondary" disabled={busy} onClick={() => resolve(decision, 'reject')}>Rechazar</button></div>
          </section>
        })}
        <div className="nx-chat-thread" aria-label="Conversación de la misión">
          {mission.chat.filter(message => message.role === 'user').map((message, index) =>
            <article className="nx-user-bubble" key={index}><span>Tú</span><p>{removeHtmlDocumentFence(message.text)}</p></article>)}
          <article className="nx-nexo-reply"><span>Nexo</span>
            {outputHtml && <HtmlPreview html={outputHtml} title="Vista previa del resultado web" />}
            <section className="nx-plan" aria-label="Plan de la misión">
              <header><strong>{nodes.length ? `PLAN V${mission.plan.at(-1)?.version ?? 1} · ${completedNodes} DE ${nodes.length}` : 'Preparando el plan…'}</strong>
                {nodes.length > 0 && <span>{progress}%</span>}</header>
              {nodes.length > 0 && <div className="nx-plan-progress" role="progressbar" aria-label="Progreso de la misión" aria-valuemin={0} aria-valuemax={100} aria-valuenow={progress}><span style={{ width: `${progress}%` }} /></div>}
              <div className="nx-plan-list">{nodes.map(node => <button className="nx-plan-step" key={node.id} onClick={() => openChild(node.id)}>
                <span className={'nx-dot ' + statusClass(stepState(node, mission))} aria-hidden="true" />
                <span className="nx-plan-copy"><strong>{node.title}</strong><small>{node.instruction}</small></span>
                <span className="nx-step-progress" aria-label={stepState(node, mission) === 'done' ? '100%' : stepState(node, mission) === 'running' ? '50%' : '0%'}><span style={{ width: stepState(node, mission) === 'done' ? '100%' : stepState(node, mission) === 'running' ? '50%' : '0%' }} /></span>
                <span className={'nx-status-pill ' + statusClass(stepState(node, mission))}>{subagentStatus(node, mission)}</span>
              </button>)}</div>
            </section>
          </article>
          {mission.state === 'completed' && <p className="nx-outcome">✓ Resultado preparado y guardado en la misión</p>}
          {output && <section className="nx-result" aria-labelledby="nx-result-title"><span className="eyebrow">ENTREGA</span><h2 id="nx-result-title">Salida</h2>
            <p className="live-text">{outputHtml ? 'Vista web lista para revisar.' : removeHtmlDocumentFence(output)}</p>
            <div className="nx-result-actions">
              <button className="button secondary compact" onClick={() => {
                const url = URL.createObjectURL(new Blob([output], { type: 'text/plain;charset=utf-8' }))
                const link = document.createElement('a'); link.href = url; link.download = 'resultado.txt'; link.click(); URL.revokeObjectURL(url)
              }}>Descargar</button>
              <button className="button secondary compact" onClick={() => {
                const escaped = output.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
                const url = URL.createObjectURL(new Blob([`<!doctype html><meta charset="utf-8"><pre>${escaped}</pre>`], { type: 'text/html' }))
                window.open(url, '_blank', 'noopener')
              }}>Abrir como documento</button>
              <button className="button secondary compact" onClick={() => void navigator.clipboard?.writeText(output)}>Copiar</button>
            </div>
            <button className="button secondary compact" onClick={() => setQuestion('Crea una vista web a partir de esta salida.')}>Crear una vista web</button>
          </section>}
        </div>
        {mission.block?.kind !== 'browser-login' && <form className="nx-followup" onSubmit={send} ref={composer}>
          <label className="sr-only" htmlFor="mission-message">Nuevo encargo o pregunta</label>
          <textarea id="mission-message" rows={1} maxLength={900} placeholder="Nuevo encargo o pregunta…" value={question} onChange={event => setQuestion(event.target.value)} onKeyDown={sendKey} />
          <button className="nx-followup-send" aria-label="Enviar" disabled={busy || !question.trim()}><ArrowUp size={18} /></button>
        </form>}
        {running(mission.state) && <button className="button secondary" disabled={busy} onClick={() => void perform(async () => setMission(await post<Mission>('missions/' + mission.id + '/cancel', {})))}>Cancelar misión</button>}
        {mission.state === 'failed' && <button className="button primary" disabled={busy} onClick={() => void perform(async () => setMission(await post<Mission>('missions/' + mission.id + '/retry', {})))}>Reintentar misión</button>}
      </>}
    </section>}
    {page === 'ajustes' && <div className="nx-settings">
      <LivePageHeader eyebrow="PREFERENCIAS" title="Ajustes" subtitle="Modelos, cuenta y permisos de Nexo." />
      <section className="surface nx-claude-card" aria-labelledby="nx-claude-title"><div>
        <h2 id="nx-claude-title">Cuenta de Claude</h2><span className={'nx-status-pill ' + (claude.state === 'connected' ? 'is-done' : '')}>{{
          disconnected: 'Desconectada', connecting: 'Conectando', connected: 'Conectada', expired: 'Caducada', quota_exhausted: 'Cuota agotada',
        }[claude.state]}</span>
        <p>Inicia sesión con Claude y pega el código de verificación.</p></div><LiveClaude compact status={claude} setStatus={setClaude} post={post} />
      </section>
      <section className="surface stack nx-default-model" aria-labelledby="nx-default-model-title">
        <h2 id="nx-default-model-title">Modelo predeterminado</h2>
        <div className="nx-model-tiles">
          {models?.models.find(model => model.id === 'claude') && <button type="button" aria-pressed={selectedModel === 'claude'}
            disabled={!models.models.find(model => model.id === 'claude')?.available} onClick={() => setSelectedModel('claude')}>
            <span>Claude (tu cuenta)</span><small>{models.models.find(model => model.id === 'claude')?.available ? 'Disponible' : 'Conecta tu cuenta para usarlo'}</small>
          </button>}
          {availableModels.filter(model => model.provider === 'vertex').map(model => <button type="button" key={model.id} aria-pressed={selectedModel === model.id}
            onClick={() => setSelectedModel(model.id)}><span>{model.label}</span>{selectedModel === model.id && <small>Seleccionado</small>}</button>)}
        </div>
      </section>
      <section className="surface stack" aria-labelledby="nx-models-title"><h2 id="nx-models-title">Modelos en Vertex AI</h2>
        <p>La disponibilidad se comprueba con una consulta breve a Vertex AI. Claude usa la cuenta conectada mediante el worker oficial; solo se pueden elegir modelos disponibles.</p>
        <ul className="nx-model-list">{availableModels.filter(model => model.provider === 'vertex').map(model => <li key={model.id}><span className="nx-model-state available" aria-hidden="true" />
          <div><strong>{model.label}</strong><small>Disponible</small></div><span className="nx-status-pill is-done">Disponible</span></li>)}</ul>
        {models && <details className="nx-unavailable-models"><summary>No disponibles ({models.models.filter(model => model.provider === 'vertex' && !model.available).length})</summary>
          <ul className="nx-model-list">{models.models.filter(model => model.provider === 'vertex' && !model.available).map(model => <li key={model.id}>
            <div><strong>{model.label}</strong><small>{model.reason ?? 'No disponible en este entorno'}</small></div><span className="nx-status-pill">No disponible</span></li>)}</ul>
        </details>}
      </section>
      <section className="surface stack" aria-labelledby="nx-permissions-title"><h2 id="nx-permissions-title">Permisos y capacidades</h2>
        {restricted && <p className="callout">Algunas capacidades requieren acceso de propietario.</p>}
        <ul className="nx-capabilities"><li>Navegador: {browserAvailable && !restricted ? 'disponible para sitios autorizados' : 'no habilitado para esta sesión'}</li>
          <li>Lienzo: {canvasAvailable && !restricted ? 'disponible en privado' : 'no disponible'}</li>
          <li>Los envíos externos requieren una aprobación explícita antes de ejecutarse.</li></ul>
      </section>
    </div>}
    {page === 'automatizaciones' && <div className="nx-automation-page"><LivePageHeader eyebrow="PROACTIVIDAD" title="Automatizaciones" subtitle="Define qué debe hacer Nexo cuando se active un disparador." />
      <LiveAutomations rules={rules} runs={agenda.recent} post={post} perform={action => { void perform(action) }} busy={busy} prefillGoal={automationGoal} /></div>}
    {page === 'actividad' && <div className="nx-activity-page"><LivePageHeader eyebrow="TRAZABILIDAD" title="Actividad" subtitle="Movimientos recientes de tus misiones y automatizaciones." />
      <section className="nx-activity-list" aria-label="Actividad reciente">
        {items.map(item => <article key={item.id}><span className="nx-activity-icon"><Glyph name="mission" size={17} /></span>
          <div><strong>{missionTitle(item.goal)}</strong><small>{item.pending ? 'Necesita una decisión' : missionStatus(item)}</small></div>
          <time>{item.createdAt ? new Date(item.createdAt).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) : '—'}</time></article>)}
        {agenda.recent.map(run => <article key={run.id}><span className="nx-activity-icon"><Glyph name="automation" size={17} /></span>
          <div><strong>{run.title}</strong><small>{run.state === 'fired' ? 'Disparador ejecutado' : run.state}</small></div>
          <time>{new Date(run.at).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}</time></article>)}
        {!items.length && !agenda.recent.length && <p className="nx-empty">Todavía no hay actividad.</p>}
      </section></div>}
    {page === 'atencion' && <div className="nx-attention-page"><LivePageHeader eyebrow="CONTROL HUMANO" title="Atención" subtitle="Solo lo que requiere tu criterio o tu permiso." />
      <LiveRuns runs={agenda.pendingEmail} attention busy={busy} open={id => void openMission(id)} resolve={resolveEmail} />
      <div className="nx-attention-grid">{pending.flatMap(item => {
        const detail = attentionDetails[item.id]
        const blockedStepId = detail?.activity?.stepIds.at(-1)
        const node = detail?.plan.at(-1)?.nodes.find(value => value.id === blockedStepId) ??
          detail?.plan.at(-1)?.nodes.find(value => detail?.steps[value.id]?.state === 'waiting')
        const publicBlock = missionBlockMessage(detail?.block) ?? ''
        if (detail?.block) return [<article className="nx-attention-card" key={item.id}>
          <span className="nx-attention-kind is-bloqueo">Bloqueo</span>
          <h2>{attentionCardTitle('Bloqueo', publicBlock, node?.title)}</h2>
          <AttentionDescription text={attentionCardSummary(publicBlock, 'Resuelve el bloqueo para reanudar la misión.')} />
          <small className="nx-attention-meta">{missionTitle(item.goal)} · {node?.title ?? 'Bloqueo'}</small>
          <div className="nx-attention-actions"><button className="button secondary" onClick={() => void openMission(item.id)}>Ver progreso</button>
            <button className="button primary" disabled={busy} onClick={() => void perform(async () => {
            const next = await post<Mission>('missions/' + item.id + '/retry', {})
            setAttentionDetails(current => ({ ...current, [item.id]: next }))
            setItems(current => current.map(value => value.id === item.id ? { ...value, state: next.state, ...missionAttention(next) } : value))
          })}>Reanudar</button></div>
        </article>]
        const decisions = detail?.decisions.filter(decision => !decision.choice) ?? []
        if (!decisions.length) return [<article className="nx-attention-card" key={item.id} role="status">
          <span className="nx-attention-kind">Decisión</span><h2>{missionTitle(item.goal)}</h2><p>Abriendo los detalles de la decisión…</p>
          <div className="nx-attention-actions"><button className="button secondary" onClick={() => void openMission(item.id)}>Ver progreso</button><button className="button primary" onClick={() => void openMission(item.id)}>Revisar misión</button></div>
        </article>]
        return decisions.map(decision => {
          const node = detail?.plan.at(-1)?.nodes.find(value => value.id === decision.stepId)
          const goal = item.goal.toLocaleLowerCase('es')
          const kind: AttentionCardKind = goal.includes('bloqueo') ? 'Bloqueo' : goal.includes('aprueba') ? 'Aprobación' : 'Decisión'
          const question = decision.question?.trim()
          const actionSummary = decision.actionSummary?.trim()
          const ask = question || actionSummary ||
            detail?.chat.find(message => message.role === 'user')?.text || item.goal
          const summary = actionSummary
            ? question ? actionSummary : attentionCardSummary(actionSummary, node?.instruction || 'Nexo espera una decisión para continuar.')
            : node?.instruction || 'Nexo espera una decisión para continuar.'
          return <article className="nx-attention-card" key={decision.id}>
            <span className={'nx-attention-kind is-' + kind.toLocaleLowerCase('es')}>{kind}</span>
            <h2>{attentionCardTitle(kind, ask, node?.title)}</h2>
            <AttentionDescription text={summary} />
            <small className="nx-attention-meta">{missionTitle(item.goal)} · {node?.title ?? 'Revisar decisión'}</small>
            <div className="nx-attention-actions">{question ? <button className="button primary" onClick={() => void openMission(item.id)}>Responder</button>
              : <><button className="button secondary" disabled={busy} onClick={() => detail && resolveAttention(detail, decision, 'reject')}>Rechazar</button>
                <button className="button primary" disabled={busy} onClick={() => detail && resolveAttention(detail, decision, 'approve')}>Aprobar</button></>}</div>
          </article>
        })
      })}</div>
      <h2 className="nx-attention-section-title">Respondidas · {Object.values(attentionDetails).reduce((sum, value) => sum + value.decisions.filter(decision => !!decision.choice).length, 0)}</h2>
      {!pending.length && !agenda.pendingEmail.length && <p className="nx-empty">No hay nada esperando tu atención.</p>}
    </div>}
  </AppShell>
}
