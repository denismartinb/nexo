import { useRef, useState } from 'react'
import { copy } from '../copy/es'
import { ParticleZ, ParticleOrb, type ParticleZHandle, type ParticleZState } from './ParticleZ'
import s from './Hero.module.css'

export type HeroWord = 'HAZLO' | 'HECHO' | 'LISTO'
const wordMeaning = { HAZLO: 'Pide un encargo', HECHO: 'Revisa el resultado', LISTO: 'Decide el siguiente paso' }

export type HeroProps = {
  word: HeroWord; onWord: (word: HeroWord) => void; state: ParticleZState; status: string; clock: string;
  working: number; pending: number; typingSignal: number; burstSignal: number; loading?: boolean; firstName?: string;
  onChat: () => void; onHome: () => void; onNew: () => void; onSettings: () => void;
  onApproval?: () => void;
}

export function Hero(props: HeroProps) {
  const anchor = useRef<HTMLSpanElement>(null)
  const particle = useRef<ParticleZHandle>(null)
  const torch = useRef<HTMLDivElement>(null)
  const [flash, setFlash] = useState(false)
  const firstName = props.firstName?.trim().normalize('NFC').split(/\s+/)[0]
  const shortName = firstName && (Array.from(firstName).length > 20 ? Array.from(firstName).slice(0, 19).join('') + '…' : firstName)
  const hour = Number(props.clock.split(':')[0])
  const greeting = hour < 6 || hour >= 21 ? 'Buenas noches' : hour < 13 ? 'Buenos días' : 'Buenas tardes'
  return <section className={s.hero} aria-label="Tu equipo, en marcha" onPointerMove={event => {
    const bounds = event.currentTarget.getBoundingClientRect()
    torch.current?.style.setProperty('--torch-x', event.clientX - bounds.left - bounds.width / 2 + 'px')
    torch.current?.style.setProperty('--torch-y', event.clientY - bounds.top - bounds.height / 2 + 'px')
  }} onClick={event => {
    if ((event.target as HTMLElement).closest('button,a')) return
    particle.current?.burst(); if (!matchMedia('(prefers-reduced-motion:reduce)').matches) setFlash(true)
  }}>
    <div ref={torch} className={s.torch} aria-hidden="true" />
    <header className={s.header}>
      <button className={s.brand} onClick={props.onSettings} aria-label={`${copy.brand}. Cuenta y ajustes`}><span aria-hidden="true" />{copy.brand}</button>
      <nav className={s.navigation} aria-label="Navegación principal"><button aria-current="page" onClick={props.onHome}>{copy.home}</button>
        <button onClick={props.onChat}>{copy.chat}{props.pending ? ` · ${props.pending}` : ''}</button></nav>
      <div className={s.right}><time>{props.clock}</time><button className={s.newTask} onClick={props.onNew}>{copy.newTask}</button></div>
    </header>
    <button className={s.mobileAccount} aria-label="Cuenta y ajustes" title="Cuenta y ajustes" onClick={props.onSettings}><ParticleOrb size={22} state={props.state} /></button>
    <div className={s.word} aria-hidden="true">{Array.from(props.word).map((letter, index) =>
      <span key={index} ref={index === 2 ? anchor : undefined} className={index === 2 ? s.anchor : undefined}>{letter}</span>)}</div>
    <ParticleZ ref={particle} anchorRef={anchor} char={props.word[2]} state={props.state} typingSignal={props.typingSignal} burstSignal={props.burstSignal} className={s.particles} />
    <div className={s.selector} aria-label="Palabra del héroe" title="Cambia la palabra que decora el inicio">{(['HAZLO', 'HECHO', 'LISTO'] as const).map(word =>
      <button key={word} onClick={() => props.onWord(word)} aria-pressed={props.word === word} title={wordMeaning[word]}>{word}</button>)}</div>
    <div className={s.intro}><p className={s.status}><span aria-hidden="true" />{props.status}</p>
      {shortName ? <h1><span>Hola, <span className={s.name} title={firstName}>{shortName}</span></span>{' '}<span>¿Qué necesitas?</span></h1>
        : <h1 className={s.greeting}>{greeting}. <span className={s.desktopGreeting}>Pide una web, una gestión, un diseño o un dato. Del resto se encarga tu equipo.</span><span className={s.mobileGreeting}>¿Qué te resuelvo?</span></h1>}</div>
    <div className={s.counters}>
      <button onClick={props.onChat}><span>{copy.working}</span><strong>{props.loading ? '…' : props.working}</strong><small>tareas con subagentes</small></button>
      <button className={s.waiting} onClick={props.onApproval} disabled={props.loading || !props.onApproval}><span>{copy.approval}{props.pending > 0 && <i aria-hidden="true" />}</span><strong>{props.loading ? '…' : props.pending}</strong><small>decisiones</small></button>
    </div>
    {flash && <div className={s.flash} aria-hidden="true" onAnimationEnd={() => setFlash(false)} />}
  </section>
}
