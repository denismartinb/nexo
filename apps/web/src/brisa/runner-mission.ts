import type { DesignRevision, Mission } from '../mission-types'

type RunnerDetail = {
  id: string; goal: string; title: string; launchSeq: number; createdAt: number; state: Mission['state'] | 'waiting_user' | 'waiting_external';
  events: { seq: number; type: string; role?: 'user' | 'assistant'; text?: string }[];
}

export function brisaMission(value: (Mission & { designs?: DesignRevision[] }) | RunnerDetail): Mission {
  if (!('launchSeq' in value)) {
    const latest = value.designs?.at(-1)
    return latest ? { ...value, designVersion: latest } : value
  }
  return {
    id: value.id, goal: value.goal || value.title, createdAt: value.createdAt, runner: true,
    state: value.state === 'waiting_user' || value.state === 'waiting_external' ? 'waiting' : value.state,
    plan: [], steps: {}, decisions: [],
    chat: value.events.flatMap(event => event.type === 'message.completed' && event.role && event.text
      ? [{ role: event.role, text: event.text }] : []),
    events: value.events.map(event => ({ id: event.seq })),
  }
}
