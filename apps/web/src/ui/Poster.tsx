import type { DesignRevision } from '../mission-types'
import { posterInk } from './poster-render'
import s from './Design.module.css'

export function Poster({ design }: { design: DesignRevision }) {
  return <span className={s.poster} role="img" aria-label={design.title}
    style={{ backgroundColor: design.background, color: `var(${posterInk(design.background)})` }}>{design.title}</span>
}
