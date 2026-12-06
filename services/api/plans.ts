import { createHash } from 'node:crypto'
import { Problem } from './mission.ts'
import { identityUidPrefix } from './user-context.ts'

export const plans = {
  free: { concurrentMissions: 3, routines: 10, dailyBudgetMicros: 20_000_000, storageBytes: 100 * 1024 * 1024 },
  paid: { concurrentMissions: 3, routines: 10, dailyBudgetMicros: 20_000_000, storageBytes: 100 * 1024 * 1024 },
} as const
export type Plan = keyof typeof plans
export const betaPlan: Plan = 'free'
export const metered = (uid: string) => uid.startsWith(identityUidPrefix)
export const quotaKey = (uid: string) => createHash('sha256').update(uid).digest('hex')
export function enforceCount(count: number, limit: number, message: string) {
  if (count >= limit) throw new Problem(429, message)
}
