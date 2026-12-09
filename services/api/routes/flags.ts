import type { Express } from 'express'
import { z } from 'zod'
import { parseRoles } from '../../../packages/contracts/src/router.ts'
import { userOverrides } from '../roles.ts'
import { flagInput } from '../flags.ts'
import { Problem } from '../mission.ts'
import type { ApiContext } from '../services.ts'
import { requireUserId } from '../user-context.ts'

// P02. Leer: cualquier usuario ve sus banderas efectivas y de dónde salen.
// Cambiar: solo el dueño verificado (IAP) o el modo local. Mientras haya un solo usuario, el dueño es el único que decide.
export function registerFlags(app: Express, { flags, localAccess, roles }: ApiContext) {
  app.get('/v1/me/flags', async (_req, res) => {
    res.set('Cache-Control', 'private, no-store')
    res.json({ flags: await flags.all(requireUserId()) })
  })
  app.patch('/v1/flags', async (req, res) => {
    if (!localAccess && res.locals.ownerVerified !== true) throw new Problem(403, 'Solo el dueño puede cambiar las banderas.')
    const { name, mode, scope } = flagInput.parse(req.body)
    const userId = requireUserId()
    await flags.set(name, mode, scope === 'global' ? 'global' : { userId })
    res.json({ flags: await flags.all(userId) })
  })
  // P26: campeones por papel (evals/roles.json) y la prueba de un brazo de la comparativa. Solo afecta con `team.live`.
  app.get('/v1/me/roles', async (_req, res) => {
    res.set('Cache-Control', 'private, no-store')
    const uid = requireUserId()
    res.json({ champions: roles ?? null, trial: await flags.rolesTrial(uid) ?? null, effective: (await userOverrides(roles, flags, uid)).overrides ?? null })
  })
  const trialInput = z.strictObject({ arm: z.string().regex(/^[a-z0-9-]{1,40}$/), roles: z.record(z.string(), z.unknown()), ttlHours: z.number().positive().max(72).default(12) })
  app.put('/v1/me/roles/trial', async (req, res) => {
    if (!localAccess && res.locals.ownerVerified !== true) throw new Problem(403, 'Solo el dueño puede probar papeles.')
    const input = trialInput.parse(req.body)
    let parsed
    try { parsed = parseRoles({ version: 1, measuredAt: new Date().toISOString(), roles: input.roles }) }
    catch (error) { throw new Problem(400, error instanceof Error ? error.message : 'Papeles no válidos.') }
    const uid = requireUserId()
    await flags.setRolesTrial(uid, { arm: input.arm, overrides: parsed.roles, ttlMs: input.ttlHours * 3_600_000 })
    console.log(JSON.stringify({ event: 'roles.trial', arm: input.arm, roles: Object.keys(parsed.roles), ttlHours: input.ttlHours }))
    res.json({ trial: await flags.rolesTrial(uid) })
  })
  app.delete('/v1/me/roles/trial', async (_req, res) => {
    if (!localAccess && res.locals.ownerVerified !== true) throw new Problem(403, 'Solo el dueño puede probar papeles.')
    await flags.setRolesTrial(requireUserId(), null)
    res.status(204).end()
  })
}
