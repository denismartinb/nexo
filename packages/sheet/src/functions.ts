// fast-formula-parser leaves these Excel functions as stubs. Arguments carry
// reference metadata; only actual numeric values participate in aggregates.
type Arg = { value: unknown }
const values = (args: Arg[]): unknown[] => args.flatMap(arg => Array.isArray(arg.value) ? arg.value.flat(Infinity) : [arg.value])
const numbers = (args: Arg[]) => values(args).filter((value): value is number => typeof value === 'number')
export const functions = {
  MAX: (...args: Arg[]) => { const all = numbers(args); return all.length ? Math.max(...all) : 0 },
  MIN: (...args: Arg[]) => { const all = numbers(args); return all.length ? Math.min(...all) : 0 },
  COUNTA: (...args: Arg[]) => values(args).filter(value => value !== null && value !== undefined).length,
  MEDIAN: (...args: Arg[]) => { const all = numbers(args).sort((a, b) => a - b), i = Math.floor(all.length / 2); return !all.length ? 0 : all.length % 2 ? all[i] : (all[i - 1] + all[i]) / 2 },
  UPPER: (arg: Arg) => String(arg.value ?? '').toLocaleUpperCase('es'),
}
