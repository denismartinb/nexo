import { useEffect, useRef, useState } from 'react'
import { Map, Marker, NavigationControl, type StyleSpecification } from 'maplibre-gl'
import 'maplibre-gl/dist/maplibre-gl.css'
type Point = { id: string; label: string; lat: number; lng: number; detail?: string }
export default function MapOutput({ points, title }: { points: Point[]; title: string }) {
  const container = useRef<HTMLDivElement>(null)
  const [selected, setSelected] = useState(points[0])
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (!container.current) return
    const css = getComputedStyle(container.current), token = (name: string) => css.getPropertyValue(name).trim()
    let map: Map | undefined
    try {
      const style: StyleSpecification = { version: 8, sources: { osm: { type: 'raster', tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'], tileSize: 256, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors' } }, layers: [{ id: 'ground', type: 'background', paint: { 'background-color': token('--nx-ground') } }, { id: 'streets', type: 'raster', source: 'osm', paint: { 'raster-saturation': -.8, 'raster-opacity': .8 } }] }
      map = new Map({ container: container.current, style, center: [points[0].lng, points[0].lat], zoom: 11 })
      map.on('error', () => setFailed(true))
      map.addControl(new NavigationControl({ showCompass: false }))
      for (const point of points) {
        const element = document.createElement('button'); element.className = 'nx-map-pin'; element.title = point.label; element.setAttribute('aria-label', point.label); element.textContent = '●'
        element.onclick = () => setSelected(point)
        new Marker({ element }).setLngLat([point.lng, point.lat]).addTo(map)
      }
      if (points.length > 1) map.fitBounds([[Math.min(...points.map(p => p.lng)), Math.min(...points.map(p => p.lat))], [Math.max(...points.map(p => p.lng)), Math.max(...points.map(p => p.lat))]], { padding: 50, maxZoom: 13, animate: false })
    } catch { setFailed(true) }
    return () => map?.remove()
  }, [points])
  return <div className="nx-map"><div ref={container} aria-label={title} role="region" />{failed && <p>El mapa no está disponible en este dispositivo.</p>}<div className="nx-map-points">{points.map(p => <button key={p.id} aria-pressed={selected?.id === p.id} onClick={() => setSelected(p)}>{p.label}</button>)}</div>{selected && <p><strong>{selected.label}</strong> · {selected.detail ?? `${selected.lat}, ${selected.lng}`}</p>}</div>
}
