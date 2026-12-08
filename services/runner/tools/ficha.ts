import { defaultTripAssumptions, fichaAssumption, fichaProposal, fichaSectionUpdate, newFicha, setAssumption, updateFicha } from '../../../packages/contracts/src/ficha.ts'
import { stayDates } from '../dates-context.ts'
import { define, text } from './types.ts'

export const fichaPropose = define(fichaProposal.shape, 'Propón una ficha y espera que el usuario pulse Empezar.', () => 'Preparando la ficha',
  async (ctx, input, toolId) => {
    const mission = await ctx.store.mission()
    // P10: un viaje sin supuestos escritos arranca con los de por defecto (y las fechas que se han entendido).
    const proposal = ctx.dates === 'on' && input.template === 'trip' && !input.assumptions?.length
      ? { ...input, assumptions: defaultTripAssumptions(stayDates(mission.goal, ctx.now?.() ?? new Date())?.say) } : input
    if (mission.display !== 'ficha' || mission.template !== proposal.template || mission.ficha?.status === 'running')
      return { error: true, text: 'La plantilla no corresponde a una propuesta de esta misión.' }
    await ctx.store.emit({ type: 'ficha.proposed', proposal }, { ficha: newFicha(proposal) })
    const started = await ctx.ask('ficha-start-' + ctx.missionId + '-' + toolId, { title: '¿Empezamos con esta ficha?', kind: 'decision',
      options: [{ id: 'start', label: 'Empezar', style: 'primary' }] })
    // P18: en una rutina desatendida la respuesta llega al momento y la ficha arranca sola.
    if (started?.choice === 'start' && started.by === 'policy') {
      const { ficha } = await ctx.store.mission()
      await ctx.store.emit({ type: 'ficha.started' }, { ficha: { ...ficha!, status: 'running' } })
      return { text: 'Ficha iniciada (rutina desatendida): rellena sus secciones.' }
    }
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

/** P10: cambia un supuesto de la ficha (lo pide la persona o lo descubre el agente) y deja constancia. */
export const assumptionSet = define(fichaAssumption.shape, 'Guarda o cambia un supuesto de la ficha (fechas, habitaciones, precio, desayuno…). Úsalo cuando la persona lo cambie y rehaz solo lo que dependa de él.',
  ({ label }) => 'Actualizando: ' + label,
  async ({ store }, assumption) => {
    const { ficha } = await store.mission()
    if (!ficha) return { error: true, text: 'Esta misión no tiene ficha.' }
    const next = setAssumption(ficha, assumption)
    if (next === ficha) return { error: true, text: 'Ya hay 8 supuestos: cambia uno existente.' }
    await store.emit({ type: 'ficha.assumption', assumption }, { ficha: next })
    return text('Supuesto guardado.')
  })
