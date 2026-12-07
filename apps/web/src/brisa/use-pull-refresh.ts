import { useRef, useState, type TouchEvent } from 'react'
export function usePullRefresh(refresh: () => Promise<unknown>) {
  const start = useRef<{ x: number; y: number } | undefined>(undefined), [distance, setDistance] = useState(0), [refreshing, setRefreshing] = useState(false)
  return { distance, refreshing, handlers: {
    onTouchStart(event: TouchEvent<HTMLElement>) {
      const touch = event.touches[0]
      if (touch && event.currentTarget.scrollTop <= 0 && !(event.target as Element).closest('button,input,textarea,[role=dialog]')) start.current = { x: touch.clientX, y: touch.clientY }
    },
    onTouchMove(event: TouchEvent<HTMLElement>) {
      const touch = event.touches[0]
      if (start.current && touch) {
        if (Math.abs(touch.clientX - start.current.x) > 25) { start.current = undefined; setDistance(0); return }
        setDistance(Math.max(0, Math.min(90, (touch.clientY - start.current.y) / 2)))
      }
    },
    onTouchEnd() {
      start.current = undefined
      if (distance >= 60 && !refreshing) { setRefreshing(true); void refresh().finally(() => setRefreshing(false)) }
      setDistance(0)
    },
    onTouchCancel() { start.current = undefined; setDistance(0) },
  } }
}
