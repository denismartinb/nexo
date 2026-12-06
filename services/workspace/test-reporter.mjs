import { tap } from 'node:test/reporters'
import { inspect } from 'node:util'

const compact = (value, limit) => String(value).slice(0, limit)
const present = (error, field) => error && Object.hasOwn(error, field)
  ? compact(inspect(error[field], { depth: 2, maxArrayLength: 10, maxStringLength: 120, customInspect: false, getters: false }), 300)
  : null

export default async function* report(source) {
  const failures = []
  async function* capture() {
    for await (const event of source) {
      const { data } = event
      if (event.type === 'test:fail' && failures.length < 24 && data.details?.error?.failureType !== 'subtestsFailed') {
        const error = data.details?.error?.cause ?? data.details?.error
        failures.push({
          name: compact(data.name, 200),
          expected: present(error, 'expected'),
          actual: present(error, 'actual'),
          stack: compact(String(error?.stack ?? error?.message ?? '').split('\n').slice(0, 4).join('\n'), 500),
        })
      }
      yield event
    }
  }
  for await (const line of tap(capture())) yield line
  yield 'NEXO_TEST_FAILURES ' + JSON.stringify(failures) + '\n'
}
