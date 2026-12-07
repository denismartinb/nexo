import { copy } from '../copy/es'
import s from './ProfileAvatar.module.css'

export function ProfileAvatar({ initials = 'N', photo, onClick, className }: {
  initials?: string; photo?: string | null; onClick: () => void; className: string;
}) {
  return <button type="button" className={`${s.button} ${className}`} aria-label={copy.settings} title={copy.settings} onClick={onClick}>
    {photo ? <img src={'data:image/jpeg;base64,' + photo} alt="" /> : <span aria-hidden="true">{initials}</span>}
  </button>
}
