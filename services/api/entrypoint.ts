export function allowedEntrypoint(mode: string | undefined, path: string) {
  if (!mode || mode === 'migration') return true
  const callback = /^\/(?:internal\/(?:tick|mission|automation\/(?:task|tick|pubsub)|runner\/(?:start|heartbeat-sweep|state|signals|checkpoint|budget|turn|effect|object|delivery))|hooks\/v1\/[^/]+)\/?$/i.test(path)
  if (mode === 'callbacks') return callback
  if (mode === 'web') return !/^\/(internal|hooks)(?:\/|$)/i.test(path)
  return false
}

export function requiresWebOwner(mode: string | undefined) {
  return mode === 'web'
}
