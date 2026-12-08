// P20 · El navegador en una ejecución desatendida de una rutina (permiso `browser`): abre la web de la rutina con la sesión
// guardada de la persona y **solo lee**. Nada se queda esperando a nadie:
//   - acciones que escriben (escribir, elegir, subir, pedir ayuda) se rechazan y el agente lo dice en el informe;
//   - si una acción pide aprobación, se rechaza en el navegador y se explica;
//   - si la web pide iniciar sesión: con el permiso `login` y una sola contraseña guardada para ese origen, entra con ella;
//     si no (o pide un código de un solo uso), se omite y el agente explica que hay que volver a entrar una vez.
import { sealBrowserCredential } from './credential-vault.ts'
import type { FullBrowserView } from './browser.ts'

export const UNATTENDED_BROWSER_ACTIONS = new Set(['navigate', 'snapshot', 'scroll', 'wait', 'tabs', 'click', 'download', 'close'])

/** Motivo para no ejecutar la acción, o nada si se puede. */
export function unattendedBrowserRefusal(kind: string, grants: ReadonlySet<string>) {
  if (!grants.has('browser')) return 'Esta rutina no tiene permiso para usar el navegador. Sigue sin él y dilo en el informe.'
  if (kind === 'request_credential') return grants.has('login') ? undefined
    : 'Esta rutina no puede iniciar sesión por su cuenta. Di en el informe que hay que volver a entrar una vez en esa web desde una misión normal.'
  if (!UNATTENDED_BROWSER_ACTIONS.has(kind))
    return 'En una ejecución desatendida el navegador solo lee: no escribe en formularios ni pide ayuda. Déjalo propuesto en el informe.'
  return undefined
}

type Worker = { operation(id: string, action: string, input?: unknown): Promise<FullBrowserView> }
type Vault = { list(uid: string, origin: string): Promise<{ id: string }[]>; use(uid: string, id: string, origin: string): Promise<{ username?: string; password: string }> }
export type UnattendedOutcome = { frame: FullBrowserView } | { refusal: string }

/** Una aprobación que nadie puede dar: se rechaza en el navegador y el agente recibe el motivo. */
export async function rejectUnattendedApproval(worker: Worker, missionId: string, frame: FullBrowserView): Promise<{ refusal: string }> {
  const view = frame.approval ? frame : await worker.operation(missionId, 'approval').catch(() => frame)
  if (view.approval) await worker.operation(missionId, 'control', { kind: 'decision', id: view.approval.id, choice: 'reject', revision: view.revision }).catch(() => undefined)
  return { refusal: 'Esa acción en la web necesita tu aprobación y en una ejecución desatendida no hay a quién pedirla. La he cancelado; déjala propuesta en el informe.' }
}

/** Inicio de sesión sin nadie delante, solo con el permiso `login` y una única contraseña guardada para ese origen. */
export async function unattendedLogin(input: { worker: Worker; vault?: Vault; uid: string; missionId: string; frame: FullBrowserView; grants: ReadonlySet<string>;
  log?: (event: Record<string, unknown>) => void }): Promise<UnattendedOutcome> {
  const { worker, vault, uid, missionId, frame, grants } = input
  const pending = frame.credential!
  const log = input.log ?? (event => console.log(JSON.stringify(event)))
  const skip = async (reason: string, refusal: string) => {
    await worker.operation(missionId, 'control', { kind: 'skip_credential', id: pending.id, revision: frame.revision }).catch(() => undefined)
    log({ event: 'routine.login', missionId, origin: pending.origin, ok: false, reason })
    return { refusal }
  }
  const again = `La sesión guardada de ${pending.origin} ya no vale. Di en el informe que hay que volver a entrar una vez en esa web desde una misión normal`
  if (!grants.has('login') || !vault) return skip('sin_permiso', again + '.')
  if (pending.fieldRef) return skip('codigo', `${pending.origin} pide un código de un solo uso y en una ejecución desatendida nadie puede darlo. Dilo en el informe.`)
  const saved = await vault.list(uid, pending.origin).catch(() => [])
  if (saved.length !== 1) return skip(saved.length ? 'varias' : 'sin_contrasena', again + (saved.length ? ' o deja una sola contraseña guardada para ella.' : ' o guarda su contraseña en Ajustes.'))
  const secret = await vault.use(uid, saved[0].id, pending.origin)
  const next = await worker.operation(missionId, 'control', { kind: 'submit_credential', id: pending.id, origin: pending.origin, revision: frame.revision,
    box: sealBrowserCredential(secret, pending) })
  log({ event: 'routine.login', missionId, origin: pending.origin, ok: true })
  return { frame: next }
}
