import { fichaProposal, fichaSectionUpdate, newFicha, updateFicha } from '../../../packages/contracts/src/ficha.ts'
import { define, text } from './types.ts'

export const fichaPropose = define(fichaProposal.shape, 'Propón una ficha y espera que el usuario pulse Empezar.', () => 'Preparando la ficha',
  async (ctx, proposal, toolId) => {
    const mission = await ctx.store.mission()
    if (mission.display !== 'ficha' || mission.template !== proposal.template || mission.ficha?.status === 'running')
      return { error: true, text: 'La plantilla no corresponde a una propuesta de esta misión.' }
    await ctx.store.emit({ type: 'ficha.proposed', proposal }, { ficha: newFicha(proposal) })
    await ctx.ask('ficha-start-' + ctx.missionId + '-' + toolId, { title: '¿Empezamos con esta ficha?', kind: 'decision',
      options: [{ id: 'start', label: 'Empezar', style: 'primary' }] })
    return { text: 'Propuesta lista. Esperando tu confirmación.', waiting: true }
  })

export const sectionUpdate = define(fichaSectionUpdate.shape, 'Rellena una sección de la ficha que el usuario ya inició.', () => 'Actualizando la ficha',
  async ({ store }, section) => {
    const { ficha } = await store.mission()
    if (ficha?.status !== 'running' || !ficha.sections.some(row => row.key === section.key))
      return { error: true, text: 'La sección no existe o aún no se ha iniciado la ficha.' }
    await store.emit({ type: 'section.updated', section }, { ficha: updateFicha(ficha, section) })
    return text('Sección actualizada.')
  })
