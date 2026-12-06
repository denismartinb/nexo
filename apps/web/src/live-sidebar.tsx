import { ArrowRight,Ellipsis,List,Plus,TriangleAlert } from 'lucide-react'
import { Glyph } from './glyph'
import type { ClaudeStatus } from './live-claude'
import type { Item } from './mission-types'
import { OrbGlyph } from './orb-glyph'

export function LiveSidebar({ page, navigate, startNew, items, claude, attentionCount, automationCount, missionOpen }: {
  page: string; navigate(page: 'inicio' | 'mision' | 'atencion' | 'automatizaciones' | 'actividad' | 'ajustes'): void
  items: Item[]; startNew(): void; claude: ClaudeStatus; attentionCount: number; automationCount: number; missionOpen: boolean
}) {
  const nav = [
    { id: 'inicio', title: 'Inicio', icon: 'home' as const },
    { id: 'mision', title: 'Misiones', icon: 'mission' as const, count: items.length },
    { id: 'atencion', title: 'Necesita tu atención', icon: 'attention' as const, count: attentionCount, amber: true },
    { id: 'automatizaciones', title: 'Automatizaciones', icon: 'automation' as const, count: automationCount },
    { id: 'actividad', title: 'Actividad', icon: 'activity' as const },
    { id: 'ajustes', title: 'Ajustes', icon: 'settings' as const },
  ]
  return <div className="nx-sidebar">
    {missionOpen ? <>
      <a href="/inicio" className="nx-rail-brand" aria-label="Nexo, Inicio" onClick={event => { event.preventDefault(); (() => navigate('inicio'))() }}><OrbGlyph /></a>
      <button type="button" className="nx-rail-new" aria-label="Nueva misión" title="Nueva misión" onClick={startNew}><Plus size={19} /></button>
      <nav className="nx-icon-nav" aria-label="Navegación principal">
        {nav.map(item => <a href={'/' + item.id} key={item.id} aria-label={item.title} title={item.title}
          aria-current={page === item.id ? 'page' : undefined} onClick={event => { event.preventDefault(); (() => navigate(item.id as 'inicio' | 'mision' | 'atencion' | 'automatizaciones' | 'actividad' | 'ajustes'))() }}>
          <Glyph name={item.icon} size={18} />
        </a>)}
      </nav>
      <a href="/ajustes" className="nx-rail-account" aria-label={claude.state === 'connected' ? 'Claude conectado' : 'Conectar Claude'} onClick={event => { event.preventDefault(); (() => navigate('ajustes'))() }}>
        <span className={'nx-dot ' + (claude.state === 'connected' ? 'is-done' : '')} aria-hidden="true" />
      </a>
    </> : <>
      <a href="/inicio" className="nx-brand" onClick={event => { event.preventDefault(); (() => navigate('inicio'))() }}><OrbGlyph /><span><strong>Nexo</strong><small>Nexo de operaciones</small></span></a>
      <button type="button" className="button primary nx-new" onClick={startNew}><Plus size={17} /> Nueva misión</button>
      <nav className="nx-primary-nav" aria-label="Navegación principal">
        {nav.map(item => <a href={'/' + item.id} key={item.id} aria-current={page === item.id ? 'page' : undefined}
          onClick={event => { event.preventDefault(); (() => navigate(item.id as 'inicio' | 'mision' | 'atencion' | 'automatizaciones' | 'actividad' | 'ajustes'))() }}>
          <Glyph name={item.icon} size={17} /><span>{item.title}</span>{item.count !== undefined && <strong className={'nx-count ' + (item.amber && attentionCount ? 'is-amber' : '')}>{item.count}</strong>}
        </a>)}
      </nav>
      <a href="/ajustes" className="nx-claude-status" aria-label={claude.state === 'connected' ? 'Claude conectado. Abrir Ajustes' : 'Conectar Claude en Ajustes'}
        onClick={event => { event.preventDefault(); (() => navigate('ajustes'))() }}><span className={'nx-dot ' + (claude.state === 'connected' ? 'is-done' : '')} aria-hidden="true" />
        <span>{claude.state === 'connected' ? 'Claude · Conectado' : 'Conectar Claude'}</span><ArrowRight size={15} aria-hidden="true" /></a>
    </>}
    <nav className="nx-mobile-nav" aria-label="Navegación móvil">
      <a href="/inicio" aria-current={page === 'inicio' ? 'page' : undefined} onClick={event => { event.preventDefault(); (() => navigate('inicio'))() }}><Glyph name="home" size={18} /><span>Inicio</span></a>
      <a href="/mision" aria-current={page === 'mision' ? 'page' : undefined} onClick={event => { event.preventDefault(); (() => navigate('mision'))() }}><List size={18} /><span>Misiones</span></a>
      <a href="/atencion" aria-current={page === 'atencion' ? 'page' : undefined} onClick={event => { event.preventDefault(); (() => navigate('atencion'))() }}><TriangleAlert size={18} /><span>Atención</span>{attentionCount > 0 && <small>{attentionCount}</small>}</a>
      <details className={'nx-mobile-more' + (['automatizaciones', 'actividad', 'ajustes'].includes(page) ? ' is-current' : '')}><summary><Ellipsis size={18} /><span>Más</span></summary>
        <div onClick={event => event.currentTarget.closest('details')?.removeAttribute('open')}><a href="/automatizaciones" onClick={event => { event.preventDefault(); (() => navigate('automatizaciones'))() }}>Automatizaciones</a>
          <a href="/actividad" onClick={event => { event.preventDefault(); (() => navigate('actividad'))() }}>Actividad</a><a href="/ajustes" onClick={event => { event.preventDefault(); (() => navigate('ajustes'))() }}>Ajustes</a></div>
      </details>
    </nav>
  </div>
}
