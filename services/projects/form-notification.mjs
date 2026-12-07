import { appendMissionEvent } from '../../packages/contracts/src/mission-events.ts'
import { ProjectError, requireValue, validUserId } from './projects.mjs'

/** Entrega el contacto al chat de su propietario; nunca arranca un agente ni envía correo. */
export function formNotification({ db, publications, now = Date.now }) {
  return async ({ id, uid, slug, fields }) => {
    const site = await publications.site(slug)
    const parts = site.project?.split('/')
    requireValue(validUserId(uid) && site.uid === uid && parts?.length === 4 && parts[0] === 'users' &&
      parts[1] === uid && parts[2] === 'projects' && /^[\w-]{1,128}$/.test(parts[3]) && /^[a-f0-9]{64}$/.test(id),
    403, 'No se pudo entregar el contacto a su propietario.')
    const missionId = parts[3], mission = `users/${uid}/missions/${missionId}`
    const messageId = 'contact-' + id
    const text = `Tu web «${slug}» ha recibido un contacto. Mensaje de una persona externa:\n\n` +
      Object.entries(fields).map(([key, value]) => `${key}: ${String(value).slice(0, 1000)}`).join('\n').slice(0, 5000)
    await db.transaction(async tx => {
      const [root, notified] = await Promise.all([tx.get(mission), tx.get(mission + '/formNotificationIds/' + id)])
      if (notified) return
      requireValue(root?.userId === uid, 404, 'No se encontró el chat del proyecto.')
      const at = now()
      const seq = await appendMissionEvent(tx, mission, root, { type: 'message.completed', missionId,
        messageId, role: 'assistant', text }, () => { throw new ProjectError(409, 'El contador de eventos no está sincronizado.') }, at)
      tx.set(mission + '/messages/' + messageId, { id: messageId, role: 'assistant', text, attachments: [], createdAt: at, deliveredAt: at })
      tx.set(mission + '/formNotificationIds/' + id, { seq })
    })
  }
}
