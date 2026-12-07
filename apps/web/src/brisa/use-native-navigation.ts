import { useEffect, useLayoutEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
export function haptic() { if (/Android/i.test(navigator.userAgent)) navigator.vibrate?.(8) }
export function useNativeNavigation() {
  const navigate = useNavigate(), location = useLocation()
  const positions = useRef(new Map<string, number>())
  useLayoutEffect(() => {
    const key = location.pathname
    const element = document.querySelector<HTMLElement>('[data-screen]')
    if (!element) return
    element.scrollTop = positions.current.get(key) ?? 0
    return () => { positions.current.set(key, element.scrollTop) }
  }, [location.pathname])
  useEffect(() => {
    if (['/', '/misiones'].includes(location.pathname)) return
    let start: { x: number; y: number; at: number } | undefined
    const down = (event: PointerEvent) => {
      if (event.pointerType === 'touch' && event.clientX <= 20 && !(event.target as Element).closest('input,textarea,[data-vaul-drawer]'))
        start = { x: event.clientX, y: event.clientY, at: performance.now() }
    }
    const up = (event: PointerEvent) => {
      if (!start) return
      const dx = event.clientX - start.x, dy = Math.abs(event.clientY - start.y), speed = dx / Math.max(1, performance.now() - start.at)
      if (dy < 80 && dx > 50 && (dx > innerWidth * .35 || speed > .5)) navigate('/')
      start = undefined
    }
    window.addEventListener('pointerdown', down); window.addEventListener('pointerup', up)
    return () => { window.removeEventListener('pointerdown', down); window.removeEventListener('pointerup', up) }
  }, [location.pathname, navigate])
}
