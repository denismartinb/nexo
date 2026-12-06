import { LayoutGroup, motion, useReducedMotion } from 'motion/react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronRight, Menu, Plus, X } from 'lucide-react'
import { Glyph, IconTile, type GlyphName } from './glyph'

const pages = [
  { id: 'inicio', name: 'Inicio', icon: 'home' },
  { id: 'mision', name: 'Misiones', icon: 'mission' },
  { id: 'atencion', name: 'Necesita tu atención', icon: 'attention' },
  { id: 'automatizaciones', name: 'Automatizaciones', icon: 'automation' },
  { id: 'canales', name: 'Canales', icon: 'channels' },
  { id: 'actividad', name: 'Actividad', icon: 'activity' },
  { id: 'ajustes', name: 'Ajustes', icon: 'settings' },
] as const
export type Page = typeof pages[number]['id']
export const layoutSpring = { type: 'spring', stiffness: 340, damping: 31 } as const
export function usePage() {
  const read = () => pages.find(page => page.id === location.hash.slice(1))?.id ?? 'inicio'
  const [page, setPage] = useState<Page>(read)
  useEffect(() => {
    const update = () => setPage(read())
    window.addEventListener('hashchange', update)
    return () => window.removeEventListener('hashchange', update)
  }, [])
  function navigate(destination: Page) {
    location.hash = destination
    setPage(destination)
    window.scrollTo({ top: 0 })
  }
  return { page, navigate }
}

export function Count({ value }: { value: number }) {
  const reduce = useReducedMotion()
  return <motion.span className="animated-count" key={value} initial={reduce ? false : { scale: .8 }} animate={{ scale: 1 }} transition={layoutSpring}>{value}</motion.span>
}

export function Heading({ title, icon, action }: { title: string; icon: GlyphName; action?: ReactNode }) {
  return <header className="page-heading"><IconTile><Glyph name={icon} /></IconTile><h1>{title}</h1>{action}</header>
}

export function HomeAgenda({ pending, scheduled, missions, children }: { pending: number; scheduled: number; missions: number; children: ReactNode }) {
  return <section className="surface agenda-column" aria-label="Agenda">
    <div className="dashboard-heading"><Glyph name="agenda" size={20} /><h2>Agenda</h2></div>
    <div className="agenda-nav">
      <a className="agenda-row textured" href="#atencion"><Glyph name="attention" size={20} /><span>Necesita tu atención</span><b><Count value={pending} /></b><ChevronRight size={16} /></a>
      <a className="agenda-row" href="#automatizaciones"><Glyph name="agenda" size={20} /><span>Programadas</span><b><Count value={scheduled} /></b><ChevronRight size={16} /></a>
      <a className="agenda-row" href="#mision"><Glyph name="mission" size={20} /><span>Todas las misiones</span><b><Count value={missions} /></b><ChevronRight size={16} /></a>
    </div>
    {children}
  </section>
}

export function AppShell({ page, navigate, pending, children, tools, primaryTools, startNew, demo = false }: { page: Page; navigate(page: Page): void;
  startNew?(): void;
  pending: number; children: ReactNode; tools?: ReactNode; primaryTools?: ReactNode; demo?: boolean }) {
  const reduce = useReducedMotion()
  const [menu, setMenu] = useState(false)
  const menuButton = useRef<HTMLButtonElement>(null)
  const brand = useRef<HTMLAnchorElement>(null)
  const main = useRef<HTMLElement>(null)
  const focusMain = useRef(false)
  useEffect(() => { setMenu(false) }, [page])
  useEffect(() => {
    if (menu) brand.current?.focus()
  }, [menu])
  useEffect(() => {
    if (focusMain.current) main.current?.focus()
    focusMain.current = false
  }, [page])
  function go(destination: Page, moveFocus = false) {
    if (moveFocus && menu) {
      if (destination === page) main.current?.focus()
      else focusMain.current = true
    }
    setMenu(false)
    navigate(destination)
  }
  const mode = demo ? 'Demo local' : 'Conectado'
  return <div className="app" onKeyDown={event => {
    if (menu && event.key === 'Escape') {
      event.preventDefault()
      setMenu(false)
      menuButton.current?.focus()
    }
  }}>
    <aside className={'sidebar ' + (menu ? 'open' : '')} id="nexo-menu">
      <a className="brand" ref={brand} aria-label="Nexo · Inicio" href="#inicio" onClick={() => go('inicio', true)}><Glyph name="nexo" /></a>
      <LayoutGroup><nav aria-label="Menú principal">{pages.map(item =>
        <a href={'#' + item.id} key={item.id} onClick={() => go(item.id, true)} aria-label={item.name} aria-current={item.id === page ? 'page' : undefined} className="nav-item">
          {item.id === page && <motion.span layoutId="nav-indicator" className="nav-active" transition={layoutSpring} />}
          <Glyph name={item.icon} /><span className="nav-tooltip" aria-hidden="true">{item.name}</span>
          {item.id === 'atencion' && pending > 0 && <small aria-hidden="true"><Count value={pending} /></small>}
        </a>)}</nav></LayoutGroup>
      <div className="sidebar-foot" title={mode}><span className="sim-dot" /><span className="sr-only">{mode}</span></div>
    </aside>
    <div className="shell">
      <header className="topbar">
        <div><button ref={menuButton} className="icon-btn mobile-menu" aria-label={menu ? 'Cerrar menú' : 'Abrir menú'} aria-expanded={menu} aria-controls="nexo-menu" onClick={() => setMenu(!menu)}>{menu ? <X size={19} /> : <Menu size={19} />}</button><span className="crumb">Espacio</span><strong>Principal</strong>{primaryTools}</div>
        <div>{tools}<button className="button secondary compact top-new" onClick={() => { startNew?.(); go('inicio'); requestAnimationFrame(() => document.getElementById('goal')?.focus()) }}><Plus size={16} /> {demo ? 'Nueva misión' : 'Nueva conversación'}</button></div>
      </header>
      <motion.main key={page} ref={main} tabIndex={-1} initial={reduce ? false : { opacity: 0, y: 10, filter: 'blur(4px)' }} animate={reduce ? undefined : { opacity: 1, y: 0, filter: 'blur(0px)' }} transition={{ duration: .30, ease: [0.22, 1, 0.36, 1] }} className={'content ' + (page === 'inicio' ? 'content-home' : '')} aria-label={pages.find(item => item.id === page)?.name}>
        {children}
      </motion.main>
      <footer className="footer">Nexo <span>{mode}</span></footer>
    </div>
  </div>
}
