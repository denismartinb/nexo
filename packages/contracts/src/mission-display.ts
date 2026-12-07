export const missionDisplays = ['answer', 'line', 'plan', 'ficha'] as const
export const missionTemplates = ['trip', 'purchase', 'paperwork', 'event', 'report'] as const
export type MissionDisplay = typeof missionDisplays[number]
export type MissionTemplate = typeof missionTemplates[number]

export function chooseDisplay({ plannedSteps, estimatedSeconds, template }: {
  plannedSteps: number; estimatedSeconds: number; template?: MissionTemplate
}): MissionDisplay {
  if (template) return 'ficha'
  if (plannedSteps <= 1 && estimatedSeconds <= 8) return 'answer'
  if (plannedSteps <= 4 && estimatedSeconds <= 60) return 'line'
  return 'plan'
}

export function canTransition(from: MissionDisplay, to: MissionDisplay): boolean {
  return missionDisplays.indexOf(from) <= missionDisplays.indexOf(to)
}

export type LiveLine = {
  phrase: string
  summary?: string
  done: boolean
  steps: { title: string; sub?: string }[]
}

export type MissionSuggestion = { label: string; prompt: string }

export function formatDuration(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000))
  if (s < 60) return `${s} s`
  const m = Math.floor(s / 60)
  if (m < 60) return s % 60 ? `${m} min ${s % 60} s` : `${m} min`
  const h = Math.floor(m / 60)
  return m % 60 ? `${h} h ${m % 60} min` : `${h} h`
}

export const collapsedLine = (summary: string, ms: number) => `${summary} · ${formatDuration(ms)}`
