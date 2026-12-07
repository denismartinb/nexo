import { copy } from '../copy/es'
import s from './SettingsButton.module.css'

export function SettingsButton({ onClick, className }: { onClick: () => void; className?: string }) {
  return <button type="button" className={className ? `${s.button} ${className}` : s.button} aria-label={copy.settings} title={copy.settings} onClick={onClick}>
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M10 3h4l.5 2.2 1.8 1 2.2-.7 2 3.5-1.7 1.5v2.9l1.7 1.6-2 3.5-2.2-.7-1.8 1-.5 2.2h-4l-.5-2.2-1.8-1-2.2.7-2-3.5 1.7-1.6v-2.9L3.5 9l2-3.5 2.2.7 1.8-1z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
    {copy.settings}
  </button>
}
