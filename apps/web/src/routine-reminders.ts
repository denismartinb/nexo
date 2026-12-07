import type { Agenda, Rule } from './live-automations'
import type { Mission } from './mission-types'

export const isPeriodic = (rule: Rule) => ['schedule', 'interval', 'cron'].includes(rule.trigger.kind)

export function isRoutineResult(mission: Mission, rules: Rule[], recent: Agenda['recent']) {
  return !!mission.routineRun || rules.some(rule => rule.id === mission.routineId && isPeriodic(rule)) ||
    recent.some(run => run.missionId === mission.id && rules.some(rule => rule.id === run.ruleId && isPeriodic(rule)))
}
