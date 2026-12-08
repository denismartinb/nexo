// P18 · Lo que puede hacer con los conectores una ejecución desatendida de una rutina: solo leer, y solo de las
// conexiones que la persona concedió al crear o editar la rutina. Nada se queda esperando una aprobación.
import { findToolManifest } from './connectors/manifest.ts'

export type ConnectorEvaluation = { decision: string; risk?: string }

/** Motivo para no ejecutar la llamada (el agente lo recibe como error y sigue), o nada si puede leer. */
export function unattendedRefusal(tool: string, evaluation: ConnectorEvaluation, grants: ReadonlySet<string>) {
  const provider = findToolManifest(tool)?.provider
  if (!provider || !grants.has(provider))
    return { unattended: true, error: true, text: 'Esta rutina no tiene permiso para usar esa conexión. Sigue sin ella y dilo en el informe.' }
  if (evaluation.decision !== 'allow' || evaluation.risk !== 'read')
    return { unattended: true, error: true, text: 'En una ejecución desatendida no hago acciones fuera de Nexo (nadie puede aprobarlas). Déjalo propuesto en el informe.' }
  return undefined
}

/** Conexiones visibles: las conectadas que además estén concedidas. */
export function unattendedProviders<T extends string>(connected: Iterable<T>, grants: ReadonlySet<string>) {
  return new Set([...connected].filter(provider => grants.has(provider)))
}
