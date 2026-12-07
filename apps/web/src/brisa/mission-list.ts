import type { Mission } from '../mission-types'
export type MissionFilter = 'Todas' | 'Esperan tu OK' | 'En curso' | 'Hechas'
export function needsYou(mission: Mission) {
  return !!(mission.f1?.attentionCount || mission.decisions.some(decision => !decision.choice))
}
export function filterMissions(missions: Mission[], filter: MissionFilter, search: string) {
  const query = search.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es-ES').trim()
  return missions.filter(mission => {
    if (filter === 'Esperan tu OK' && !needsYou(mission)) return false
    if (filter === 'En curso' && !['running', 'queued', 'waiting', 'paused'].includes(mission.state)) return false
    if (filter === 'Hechas' && mission.state !== 'completed') return false
    return mission.goal.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('es-ES').includes(query)
  }).sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0) || a.id.localeCompare(b.id))
}
export function missionDateGroup(createdAt: number, now = Date.now()) {
  const today = new Date(now); today.setHours(0, 0, 0, 0)
  const monday = new Date(today); monday.setDate(today.getDate() - (today.getDay() + 6) % 7)
  return createdAt >= today.getTime() ? 'Hoy' : createdAt >= monday.getTime() ? 'Esta semana' : 'Anteriores'
}
