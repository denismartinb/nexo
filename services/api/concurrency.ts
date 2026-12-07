export async function eachConcurrent<T>(items: readonly T[], limit: number, work: (item: T) => Promise<unknown>) {
  if (!Number.isInteger(limit) || limit < 1) throw new RangeError('Invalid concurrency')
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await work(items[next++])
  }))
}
