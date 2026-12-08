export function allowedEntrypoint(mode: string | undefined, path: string, method = 'POST') {
  if (!mode || mode === 'migration') return true
  const callback = /^\/(?:internal\/(?:tick|mission|sites\/serve|notifications\/sweep|automation\/(?:task|tick|pubsub)|routines\/(?:fire|sweep|connector-event)|runner\/(?:start|heartbeat-sweep|state|inputs|project|connector|browser|artifact-tool|routine|routine-state|email|github|read|signals|checkpoint|budget|turn|effect|object|delivery)|apps\/(?:deliver|classify|sweep))|hooks\/(?:v1\/)?[^/]+)\/?$/i.test(path)
  if (mode === 'callbacks') return callback && method === 'POST'
  if (mode === 'web') return !/^\/(internal|hooks)(?:\/|$)/i.test(path)
  return false
}

export function requiresWebOwner(mode: string | undefined) {
  return mode === 'web'
}
