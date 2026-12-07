import type { EventInput } from './runner-service.ts'

type Redact = (values: string[]) => Promise<string[]> | undefined
const structural = new Set(['id', 'parentId', 'messageId', 'missionId', 'memoryId', 'toolUseId', 'subagentId', 'artifactIds',
  'type', 'state', 'kind', 'role', 'style', 'risks', 'mode'])
const hidden = '••••'

async function safeText(values: string[], redact: Redact) {
  if (!values.length) return []
  const result = await redact(values)?.catch(() => undefined)
  return result?.length === values.length ? result : values.map(value => value ? hidden : value)
}

export async function credentialSafeText(text: string, redact: Redact) {
  return (await safeText([text], redact))[0]
}

export async function credentialSafeEvents(events: EventInput[], redact: Redact) {
  const complete = events.filter(event => event.type !== 'message.delta')
  const values: string[] = []
  function walk(value: unknown, map: (text: string) => string, name?: string): unknown {
    if (typeof value === 'string') return name && structural.has(name) ? value : map(value)
    if (Array.isArray(value)) return value.map(item => walk(item, map, name))
    if (value && typeof value === 'object')
      return Object.fromEntries(Object.entries(value).map(([field, item]) => [field, walk(item, map, field)]))
    return value
  }
  walk(complete, text => { values.push(text); return text })
  const result = await safeText(values, redact)
  let index = 0
  return walk(complete, () => result[index++]) as EventInput[]
}
