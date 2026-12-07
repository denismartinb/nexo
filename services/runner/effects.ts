import type { RunnerStore, ToolResult } from './store.ts'

type EffectStore = Pick<RunnerStore, 'claim' | 'complete'>

export async function once(store: EffectStore, toolUseId: string, action: () => Promise<ToolResult>): Promise<ToolResult> {
  const claim = await store.claim(toolUseId)
  if (claim.state === 'done') return claim.result
  if (claim.state === 'pending') return { error: true, text: 'No se pudo verificar una ejecución anterior. No se repetirá automáticamente.' }
  const result = await action()
  await store.complete(toolUseId, result)
  return result
}
