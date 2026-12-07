import type { Express } from 'express'
import { flagInput } from '../flags.ts'
import { Problem } from '../mission.ts'
import type { ApiContext } from '../services.ts'
import { requireUserId } from '../user-context.ts'

// P02. Leer: cualquier usuario ve sus banderas efectivas y de dónde salen.
// Cambiar: solo el dueño verificado (IAP) o el modo local. Mientras haya un solo usuario, el dueño es el único que decide.
export function registerFlags(app: Express, { flags, localAccess }: ApiContext) {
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
}
