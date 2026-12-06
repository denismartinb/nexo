import { useEffect, useRef } from 'react'
import type { DesignRevision } from '../mission-types'
import { drawPoster } from './poster-render'
import s from './Design.module.css'

export function Poster({ design }: { design: DesignRevision }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  useEffect(() => { if (canvas.current) drawPoster(canvas.current, design) }, [design])
  return <canvas ref={canvas} className={s.poster} role="img" aria-label={[design.title, design.subtitle, design.action].filter(Boolean).join(' · ')} />
}
