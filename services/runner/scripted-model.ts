import { decide } from './policy.ts'
import { once } from './effects.ts'
import type { AgentSession } from './session.ts'
import type { Checkpoint } from './store.ts'
import type { ToolContext } from './tools/types.ts'
import { executeTool } from './tools/index.ts'

export class ScriptedAgent implements AgentSession {
  private turns = 0
  async restore(checkpoint: Checkpoint) { this.turns = Number(checkpoint.object) || 0 }
  async checkpoint() { return { id: 'scripted', object: String(this.turns) } }
  async turn(input: string, ctx: ToolContext) {
    this.turns++
    const current = this.turns
    const run = (key: Parameters<typeof executeTool>[1], data: unknown) => executeTool(ctx, key, 'scripted-' + current + '-' + key, data)
    await run('status_set', { phrase: 'Organizando el trabajo' })
    const free = /gratuit/i.test(input)
    const research = free ? 'Comparar solo opciones gratuitas' : 'Comparar opciones disponibles'
    await run('plan_update', { steps: [{ id: 'research', title: research, state: 'active' }] })
    const id = 'scripted-send'
    const previous = await ctx.store.attention(id)
    const approval = decide(id.replace('-', '_'), { scripted: true })
    if (approval.decision === 'ask' && (/envía|send/i.test(input) || previous)) {
      const body = 'Resumen preparado para el equipo.'
      const resolution = await ctx.ask(id, {
        kind: 'approval', title: '¿Apruebas la simulación del envío al equipo?',
        action: { verb: 'Enviar', target: 'equipo de prueba', summary: 'Enviar el resumen al equipo de prueba', risks: [...approval.risks] },
        preview: { type: 'text', content: body, editable: true },
        options: [{ id: 'approve', label: 'Aprobar', style: 'primary' }, { id: 'reject', label: 'Rechazar', style: 'secondary' }],
      })
      if (resolution?.choice === 'approve') await once(ctx.store, id, async () => {
        const confirmed = previous?.preview?.type === 'text' ? previous.preview.content : body
        const text = resolution.edit ?? confirmed
        await ctx.store.emit({ type: 'tool.completed', tool: 'scripted_send', toolUseId: id, ok: true, summary: text })
        return { text }
      })
    }
    if (/csv|informe/i.test(input)) {
      await run('files_write', { path: 'informe.md', text: '# Informe\n\n' + research })
      await run('artifact_save', { path: 'informe.md', kind: 'document', title: 'Informe' })
    }
    const spent = /tope|presupuesto/i.test(input) ? 100_000 : 300
    return { text: research + '.', model: 'scripted', usage: { input_tokens: 400, output_tokens: spent } }
  }
}
