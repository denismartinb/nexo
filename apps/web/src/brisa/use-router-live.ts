// P15 · `router.live`: si Inicio pregunta al enrutador y cómo leer una rutina para poder deshacer su cambio.
import { useQuery } from '@tanstack/react-query'
import { optionalRequest, sessionUserKey } from '../client'
import type { Rule } from '../live-automations'
import type { EditableRoutine, RoutineInput } from '../ui/RoutineForm'

export function useRouterLive(enabled: boolean, rules: Rule[], editable?: EditableRoutine[] | null) {
  const flags = useQuery({ queryKey: ['brisa', sessionUserKey(), 'flags'], enabled,
    queryFn: async ({ signal }) => (await optionalRequest<{ flags: { name: string; mode: string }[] }>('me/flags', { signal }))?.flags ?? [] })
  const routineInput = (id: string): RoutineInput | undefined => {
    const rule: EditableRoutine | undefined = rules.find(rule => rule.id === id) ?? editable?.find(rule => rule.id === id)
    if (!rule || !['schedule', 'interval', 'cron'].includes(rule.trigger.kind)) return
    const trigger = rule.trigger.kind === 'cron' ? { kind: 'cron' as const, expression: rule.trigger.expression }
      : { kind: 'interval' as const, everyMinutes: (rule.trigger as { everyMinutes: number }).everyMinutes }
    return { title: rule.title, instruction: rule.instruction ?? (rule.action.kind === 'mission' ? rule.action.goal : rule.action.text),
      ...(rule.timezone ? { timezone: rule.timezone } : {}), trigger }
  }
  return { live: !!flags.data?.some(flag => flag.name === 'router.live' && flag.mode === 'on'), routineInput }
}
