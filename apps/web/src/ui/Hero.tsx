import { useRef } from 'react'
import { copy } from '../copy/es'
import { ParticleZ, type ParticleZHandle, type ParticleZState } from './ParticleZ'
import { ProfileAvatar } from './ProfileAvatar'
import s from './Hero.module.css'

export type HeroProps = {
  state: ParticleZState; status: string; clock: string;
  working: number; pending: number; typingSignal: number; burstSignal: number; loading?: boolean; firstName?: string;
  onChat: () => void; onHome: () => void; onSettings: () => void;
  avatar?: { initials?: string; photo?: string | null }; onApproval?: () => void; onNotificationMode?: () => void;
}
export function Hero(props: HeroProps) {
  const anchor = useRef<HTMLSpanElement>(null), particle = useRef<ParticleZHandle>(null)
  const name = props.firstName?.trim().normalize('NFC').split(/\s+/)[0]
  return <section className={s.hero} aria-label={copy.v21.heroLabel}>
    <header className={s.header}>
      <button className={s.brand} onClick={props.onHome} aria-label={copy.brand + '. ' + copy.home}><span aria-hidden="true" />{copy.brand}</button>
      <ProfileAvatar className={s.settings} onClick={props.onSettings} onHold={props.onNotificationMode} initials={props.avatar?.initials} photo={props.avatar?.photo} />
    </header>
    <div className={s.intro}>
      <button className={s.status} onClick={props.onApproval ?? props.onChat} data-active={props.pending > 0 || props.working > 0}>
        <span aria-hidden="true" />{props.status}
      </button>
      <h1><span>{name ? copy.v21.hello(name) : copy.v21.helloFallback}</span>{' '}<span>{copy.v21.whatDoYouNeed}</span></h1>
    </div>
    <div className={s.word} aria-hidden="true"><span>HA</span><span ref={anchor} className={s.anchor}>Z</span><span>LO</span></div>
    <ParticleZ ref={particle} anchorRef={anchor} char="Z" state={props.state} typingSignal={props.typingSignal} burstSignal={props.burstSignal} className={s.particles} />
  </section>
}
