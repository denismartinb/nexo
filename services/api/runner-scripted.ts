import { randomUUID } from 'node:crypto'
import type { RunnerLaunch } from '@nexo/contracts'
import type { EventInput, RunnerService } from './runner-service.ts'
import { ScriptedModel } from './scripted-model.ts'

export async function runScriptedMission(runner: RunnerService, launch: RunnerLaunch, token: string) {
  const model = new ScriptedModel()
  const save = (events: EventInput[], delivered?: string[]) =>
    runner.checkpoint(launch, token, { checkpointId: randomUUID(), events, delivered })
  const snapshot = () => runner.runnerSnapshot(launch, token)
  const initial = (await snapshot()).mission
  await save([{ type: launch.seq === 1 ? 'mission.started' : 'mission.resumed' },
    { type: 'plan.updated', steps: [{ id: 'investigar', title: 'Entender el objetivo', state: 'active' }] }])
  await model.prompt('Prepara un borrador para la misión.', { goal: initial.goal })
  const { mission, attention, messages } = await snapshot()

  const itemId = 'send-' + mission.id
  const send = attention.find(item => item.id === itemId)
  if (/\b(?:env[ií]a|enviar)\b/iu.test(mission.goal) && !send) {
    await save([{ type: 'attention.requested', item: {
      kind: 'approval', id: itemId, missionId: mission.id, state: 'open', createdAt: Date.now(), title: '¿Envío este correo a Ana?',
      action: { verb: 'send', target: 'ana@example.org', summary: 'Enviar un correo a Ana', risks: ['send'] },
      preview: { type: 'text', content: 'Hola Ana, el borrador está listo.', editable: true },
      options: [{ id: 'approve', label: 'Aprobar', style: 'primary' }, { id: 'reject', label: 'Rechazar', style: 'danger' }],
    } }])
    return
  }
  if (send?.state === 'open') return

  const goal = messages.at(-1)?.text ?? mission.goal
  if (messages.length) await save([{ type: 'plan.updated', steps: [{ id: 'enfoque', title: goal.slice(0, 240), state: 'active' }] }],
    messages.map(message => message.id))
  if (!await runner.checkBudget(launch, token)) return
  const answer = await model.prompt('Completa la misión con el objetivo indicado.', { goal })
  const inflate = /presupuesto inflado/i.test(mission.goal) && mission.usage.costCents === 0
  const usage = await runner.recordTurn(launch, token, randomUUID(), {
    inputTokens: 0, cachedTokens: 0, outputTokens: inflate ? Math.min(10_000_000, Math.ceil(mission.usage.budgetCents * 400)) : 80,
  })
  if (!usage.continue) return
  const events: EventInput[] = []
  if (send?.resolution?.choice === 'approve') events.push({
    type: 'tool.completed', toolUseId: itemId, tool: 'send', ok: true,
    summary: send.resolution.edit ?? (send.preview?.type === 'text' ? send.preview.content : ''),
  })
  events.push({ type: 'message.completed', messageId: randomUUID(), role: 'assistant', text: answer },
    { type: 'mission.completed', summary: answer, artifactIds: [] })
  await save(events)
}
