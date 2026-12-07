import { useLayoutEffect, useRef, type RefObject } from 'react'

export function useThemePalette(redraw: RefObject<() => void>) {
  const palette = useRef({ ink: '', accent: '', halo: '', key: '' })
  useLayoutEffect(() => {
    const update = () => {
      const style = getComputedStyle(document.documentElement)
      const ink = style.getPropertyValue('--nx-ink').trim()
      const accent = style.getPropertyValue('--nx-accent').trim()
      const haloRgb = style.getPropertyValue('--nx-orb-halo-default-rgb').trim()
      const key = [ink, accent, haloRgb].join('|')
      if (palette.current.key === key) return
      palette.current = { ink, accent, halo: style.getPropertyValue('--nx-orb-halo-default').trim(), key }
      redraw.current()
    }
    const observer = new MutationObserver(update)
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-palette'] })
    update()
    return () => observer.disconnect()
  }, [redraw])
  return palette
}
