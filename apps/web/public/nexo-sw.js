const canApprove = ({ mission, decision }) => decision?.safeToApprove === true &&
  typeof decision.id === 'string' && decision.id.startsWith(mission + '.') &&
  Number.isInteger(decision.version) && decision.version > 0

self.addEventListener('push', event => {
  let payload
  try { payload = event.data?.json() } catch { return }
  if (!payload || !/^[a-f0-9]{64}$/.test(payload.mission) || !/^[1-9][0-9]{0,9}$/.test(payload.id) || typeof payload.title !== 'string') return
  const actions = canApprove(payload) ? [{ action: 'approve', title: 'Aprobar' }, { action: 'view', title: 'Ver' }] : [{ action: 'view', title: 'Ver' }]
  event.waitUntil(self.registration.showNotification(payload.title, {
    icon: '/nexo-z.svg', tag: 'mission-' + payload.mission, data: payload, actions,
    ...(typeof payload.body === 'string' ? { body: payload.body } : {}),
  }))
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const { mission, id, decision } = event.notification.data ?? {}
  if (!/^[a-f0-9]{64}$/.test(mission) || !/^[1-9][0-9]{0,9}$/.test(id)) return
  let open = '/chat?m=' + mission
  const post = (path, body) => fetch(path, {
    method: 'POST', credentials: 'same-origin', redirect: 'error',
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(4000),
  }).catch(() => null)
  event.waitUntil((async () => {
    const opened = post('/v1/notifications/' + mission + '/' + id + '/open', {})
    if (event.action === 'approve' && canApprove({ mission, decision })) {
      const approved = await post('/v1/decisions/' + encodeURIComponent(decision.id) + '/resolve', { choice: 'approve', version: decision.version, fromNotification: true })
      if (approved?.ok) { await opened; return }
      if (approved?.status === 409) open += '&aviso=aprobacion-cambio'
    }
    const windowList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    const client = windowList.find(item => item.url === new URL(open, self.location.origin).href)
    if (client) await client.focus()
    else await self.clients.openWindow(open)
    await opened
  })())
})
