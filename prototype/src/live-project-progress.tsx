import { projectStageLabels, type ProjectProgress } from './project-progress'

export function LiveProjectProgress({ progress, state }: { progress: ProjectProgress; state: string }) {
  const halted = state === 'failed' || state === 'cancelled'
  const stages = projectStageLabels(progress)
  const current = stages.find(item => item.current)
  return <section className="callout stack project-progress" aria-label={'Progreso de la revisión v' + progress.version}>
    <strong role="status">{'Revisión v' + progress.version + ' · ' +
      (progress.stage === 'done' ? 'Re-test superado' : (halted ? 'Detenida en ' : '') + current?.label)}</strong>
    <ol aria-label="Etapas de la revisión">
      {stages.map(({ stage, label, current }) => <li key={stage} aria-current={current ? 'step' : undefined}>{label}</li>)}
    </ol>
  </section>
}
