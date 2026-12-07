type PendingItem = { pending?: number | null }
export type AttentionCardKind = 'Bloqueo' | 'Decisión' | 'Aprobación'

export function missionAttention(mission: { state: string; decisions: { choice?: string }[]; block?: unknown }) {
  const blocked = !!mission.block
  const pending = ['waiting', 'running'].includes(mission.state)
    ? mission.decisions.filter(decision => !decision.choice).length + Number(blocked) : 0
  return { pending, blocked }
}

export function sumAttentionCount(items: readonly PendingItem[], extra = 0) {
  const itemCount = items.reduce((total, item) =>
    total + (typeof item.pending === 'number' && Number.isFinite(item.pending) ? Math.max(0, item.pending) : 0), 0)
  return itemCount + (Number.isFinite(extra) ? Math.max(0, extra) : 0)
}

function cleanText(value: string) {
  return value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
}

function firstSentence(value: string) {
  return value.match(/^.*?[.!?](?=\s|$)/u)?.[0] ?? value
}

export function attentionCardTitle(kind: AttentionCardKind, ask: string | undefined, stepTitle: string | undefined) {
  const cleaned = cleanText(ask ?? '')
  const sentence = firstSentence(cleaned)
  const source = sentence || `${kind}: ${stepTitle?.trim() || 'Revisar pendiente'}`
  return source.length > 90 ? `${source.slice(0, 89).trimEnd()}…` : source
}

export function attentionCardSummary(text: string, fallback: string) {
  const cleaned = cleanText(text)
  const sentence = firstSentence(cleaned)
  return cleaned.slice(sentence.length).trim() || fallback
}
