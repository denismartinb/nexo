export function missionTitle(value: string) {
  const beforeCode = value.includes('```') ? value.slice(0, value.indexOf('```')) : value
  const text = (beforeCode || value)
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const firstSentence = text.split(/(?<=[.!?])\s+/u, 1)[0].replace(/[:\s]+$/u, '')
  return firstSentence.length > 80 ? `${firstSentence.slice(0, 79).trimEnd()}…` : firstSentence
}
