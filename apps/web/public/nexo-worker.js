self.addEventListener('push', event => {
  event.waitUntil((async () => {
    const subscription = await self.registration.pushManager.getSubscription()
    if (!subscription) return
    let items = [], user
    try {
      const response = await fetch('/v1/me/push/pending', {
        method: 'POST', credentials: 'same-origin', redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: subscription.endpoint }),
      })
      if (response.ok) { user = response.headers.get('X-Nexo-User'); items = (await response.json()).items }
    } catch { /* Una sesión cerrada nunca autoriza acciones. */ }
    if (!user || !items.length) {
      await self.registration.showNotification('Nexo', { body: 'Abre Nexo si quieres revisar los avisos.', icon: '/nexo-z.svg', tag: 'nexo' })
      return
    }
    await Promise.all(items.map(item => self.registration.showNotification('Nexo necesita tu OK', {
      body: item.mayApprove ? 'Preparar en privado: ' + item.title : 'Abre Nexo para revisar la decisión.',
      icon: '/nexo-z.svg',
      tag: user + ':' + item.decision + ':' + item.version,
      actions: [...(item.mayApprove ? [{ action: 'approve', title: 'Aprobar' }] : []), { action: 'view', title: 'Ver' }],
      data: { mission: item.mission, decision: item.mayApprove ? item.decision : undefined, version: item.version, user },
    })))
  })())
})

self.addEventListener('notificationclick', event => {
  event.notification.close()
  const { mission, decision, version, user } = event.notification.data ?? {}
  if (!/^[a-f0-9]{64}$/.test(mission) || typeof user !== 'string') {
    event.waitUntil(self.clients.openWindow('/'))
    return
  }
  event.waitUntil((async () => {
    const path = '/chat?m=' + mission
    if (event.action === 'approve' && typeof decision === 'string' && decision.startsWith(mission + '.') &&
      /^[a-z][a-z0-9-]{0,63}$/.test(decision.slice(65)) && Number.isSafeInteger(version) && version > 0) {
      try {
        await fetch('/v1/decisions/' + decision + '/resolve', {
          method: 'POST', credentials: 'same-origin', redirect: 'error',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ choice: 'approve', version, notification: user }),
        })
      } catch { /* El chat muestra si la aprobación sigue pendiente. */ }
    }
    await self.clients.openWindow(path)
  })())
})
