import { readFile } from 'node:fs/promises'
import { resolveDates, todayLine, type DateResolution } from '../../packages/contracts/src/dates.ts'
import type { ToolContext } from './tools/types.ts'

/** P10: lo que el agente recibe sobre fechas en cada turno (con `dates.rule` encendida). */
export function datesBlock(text: string, now: Date, rules: string) {
  const found = resolveDates(text, now)
  return [todayLine(now), rules.trim(),
    ...(found.length ? ['En este encargo:', ...found.map(f => `- «${f.phrase}» → ${f.say}` + (f.end ? ` [${f.start} a ${f.end}]` : ` [${f.start}]`))] : [])].join('\n')
}

/** Primer intervalo del texto, para el supuesto «Fechas» de la ficha. */
export function stayDates(text: string, now: Date): DateResolution | undefined {
  return resolveDates(text, now).find(item => item.end)
}

/** Instrucciones extra del turno según la bandera. En sombra solo registra lo que habría resuelto. */
export async function datesInstructions(ctx: Pick<ToolContext, 'dates' | 'now' | 'store'>, text: string) {
  if (!ctx.dates || ctx.dates === 'off') return ''
  const now = ctx.now?.() ?? new Date()
  const goal = (await ctx.store.mission()).goal
  const source = goal + '\n' + text
  if (ctx.dates === 'shadow') {
    const found = resolveDates(source, now)
    if (found.length) console.info(JSON.stringify({ event: 'dates.shadow', resolved: found.map(({ phrase, start, end, rule }) => ({ phrase, start, end, rule })) }))
    return ''
  }
  return '\n' + datesBlock(source, now, await readFile(new URL('./prompts/dates.md', import.meta.url), 'utf8'))
}
