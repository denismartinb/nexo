// P26 · Campeones por papel. `evals/roles.json` lo escribe la comparativa de la batería; la API lo lee al arrancar y lo
// manda al Runner como `overrides` de `pickModel`. Si el archivo no es válido no se usa (se registra `roles.invalid`)
// y siguen los priores del contrato: un campeón mal escrito nunca llega a producción en silencio.
import { readFileSync } from 'node:fs'
import { parseRoles, rolesOverrides, type RolesFile } from '../../packages/contracts/src/router.ts'
import type { Flags } from './flags.ts'

export function loadRoles(env: Record<string, string | undefined> = process.env, log = (line: string) => console.error(line)): RolesFile | undefined {
  const path = env.NEXO_ROLES_FILE ?? new URL('../../evals/roles.json', import.meta.url)
  try { return parseRoles(JSON.parse(readFileSync(path, 'utf8'))) }
  catch (error) {
    log(JSON.stringify({ event: 'roles.invalid', reason: error instanceof Error ? error.message.slice(0, 200) : 'desconocido' }))
    return undefined
  }
}

/** Overrides efectivos para un usuario: campeones medidos y, encima, su prueba de papeles vigente (un brazo de P26). */
export async function userOverrides(champions: RolesFile | undefined, flags: Pick<Flags, 'rolesTrial'>, uid: string) {
  const trial = await flags.rolesTrial(uid).catch(() => undefined)
  return { overrides: rolesOverrides(champions, trial?.overrides), arm: trial?.arm }
}
