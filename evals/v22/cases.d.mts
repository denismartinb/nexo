// Tipos mínimos de cases.mjs para quien lo importa desde TypeScript (runner/dates.test.ts compara la regla de fechas).
export function nextOccurrence(day: number, today?: Date): Date
export const CASES: { id: string; group: string; goal: string; [key: string]: unknown }[]
export function resolveGoal(c: { goal: string }, fixtures: string): string
export function selectCases(spec?: string): typeof CASES
