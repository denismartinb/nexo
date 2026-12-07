export function workerCallers(allowlist, legacyCaller) {
  if (allowlist === undefined) return new Set(legacyCaller ? [legacyCaller] : [])
  const callers = allowlist.split(',').map(value => value.trim())
  if (!callers.every(caller => /^[a-z0-9-]+@[a-z0-9-]+\.iam\.gserviceaccount\.com$/.test(caller)))
    throw Error('Lista de identidades del worker inválida.')
  return new Set(callers)
}

export function isWorkerCaller(payload, callers) {
  return payload?.email_verified === true && callers.has(payload.email)
}
