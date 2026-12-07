export function allowedEntrypoint(mode: string | undefined, path: string, method = 'POST') {
  if (!mode || mode === 'migration') return true
  if (/^\/internal\/gmail-index\/(?:push|sync|tick)\/?$/i.test(path)) return mode === 'callbacks' && method === 'POST'
  const callback = /^\/(?:internal\/(?:tick|mission|sites\/serve|notifications\/sweep|automation\/(?:task|tick|pubsub)|routines\/(?:fire|sweep|connector-event)|runner\/(?:start|heartbeat-sweep|state|inputs|project|connector|browser|signals|checkpoint|budget|turn|effect|object|delivery))|hooks\/(?:v1\/)?[^/]+)\/?$/i.test(path)
  if (mode === 'callbacks') return callback && method === 'POST'
  if (mode === 'web') return !/^\/(internal|hooks)(?:\/|$)/i.test(path)
  return false
}

export function requiresWebOwner(mode: string | undefined) {
  return mode === 'web'
}
