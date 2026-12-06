type PendingItem = { pending?: number | null }

export function sumAttentionCount(items: readonly PendingItem[], extra = 0) {
  const itemCount = items.reduce((total, item) =>
    total + (typeof item.pending === 'number' && Number.isFinite(item.pending) ? Math.max(0, item.pending) : 0), 0)
  return itemCount + (Number.isFinite(extra) ? Math.max(0, extra) : 0)
}

export function attentionCardTitle(stepTitle: string | undefined, question: string | undefined) {
  const source = stepTitle?.trim() || question?.trim() || 'Decisión pendiente'
  const cleaned = source.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
  const sentence = stepTitle?.trim() ? cleaned : cleaned.split(/(?<=[.!?])\s+/u, 1)[0]!
  return sentence.length > 90 ? `${sentence.slice(0, 89).trimEnd()}…` : sentence
}
