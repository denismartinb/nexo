export const projectStages = [
  ['design', 'Diseño'], ['code', 'Código'], ['build', 'Build/test'], ['browser', 'Navegador'],
  ['approval', 'Aprobación'], ['release', 'Release privada'], ['retest', 'Re-test'],
] as const

export type ProjectProgress = { version: number; stage: (typeof projectStages)[number][0] | 'done'; attempt: number }

export function projectStatus(state: string, fallback: string, progress?: ProjectProgress) {
  if (!progress) return fallback
  return (state === 'running' || state === 'queued' ? 'En ejecución' : fallback) + ' · v' + progress.version
}

export function projectStageLabels(progress: ProjectProgress) {
  return projectStages.map(([stage, label]) => ({
    stage,
    label: stage === 'build' && progress.stage === 'build' ? label + ' · intento ' + progress.attempt : label,
    current: stage === progress.stage,
  }))
}
