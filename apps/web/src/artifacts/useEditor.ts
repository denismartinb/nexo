import { useCallback, useEffect, useRef, useState } from 'react'
import type { ArtifactRecord } from '../../../../packages/contracts/src/artifacts'

export type EditorTransport = <T>(path: string, body?: unknown, signal?: AbortSignal) => Promise<T>
export const editorRequest: EditorTransport = async (path, body, signal) => {
  const response = await fetch(path, { method: body === undefined ? 'GET' : 'POST', credentials: 'same-origin', signal,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) })
  const value = await response.json()
  if (!response.ok) throw new Error(response.status === 409 ? 'El archivo ha cambiado. Actualiza y vuelve a intentarlo.' : 'No se pudo guardar el cambio. Vuelve a intentarlo.')
  return value
}
export function useEditor<T>({ artifactId, kind, initial, initialVersion = 1, transport = editorRequest, live = true, readOnly = false, onSaved }: {
  artifactId: string; kind: 'sheet' | 'canvas'; initial?: T; initialVersion?: number; transport?: EditorTransport; live?: boolean; readOnly?: boolean; onSaved?: (record: ArtifactRecord) => void
}) {
  const [content, setContent] = useState<T | undefined>(initial), [version, setVersion] = useState(initialVersion)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [summary, setSummary] = useState('')
  const [undoVersion, setUndoVersion] = useState<number>(), [changed, setChanged] = useState<string[]>([])
  const versionRef = useRef(version), busyRef = useRef(false), pending = useRef<unknown>(undefined), loaded = useRef(!!initial)
  versionRef.current = version
  const path = '/v1/artifacts/' + encodeURIComponent(artifactId) + '/' + kind
  const refresh = useCallback(async (signal?: AbortSignal) => {
    const next = await transport<{ artifact: ArtifactRecord; content: T }>(path + (readOnly ? '?version=' + initialVersion : ''), undefined, signal)
    if (!signal?.aborted && !busyRef.current && (!loaded.current || next.artifact.version > versionRef.current)) {
      loaded.current = true; setContent(next.content); setVersion(next.artifact.version); onSaved?.(next.artifact)
    }
  }, [path, transport, onSaved, readOnly, initialVersion])
  useEffect(() => {
    const abort = new AbortController()
    if (!initial) void refresh(abort.signal).catch(reason => { if (!abort.signal.aborted) setError(reason.message) })
    if (!live || readOnly) return () => abort.abort()
    // Polling closes the gap across Cloud Run replicas; SSE accelerates updates on this replica.
    const poll = setInterval(() => { if (!busyRef.current) void refresh(abort.signal).catch(() => {}) }, 4000)
    const stream = new EventSource('/v1/artifacts/' + encodeURIComponent(artifactId) + '/editor-events')
    stream.onmessage = event => {
      try {
        const data = JSON.parse(event.data)
        if (data.change) { setChanged(data.change.ops.filter((op: { op: string }) => op.op === 'set').map((op: { a1: string }) => op.a1)); setSummary(data.change.summary) }
        if (data.patch) setSummary(data.patch.summary)
        if (data.version > versionRef.current && !busyRef.current) void refresh(abort.signal).catch(() => {})
      } catch {}
    }
    return () => { abort.abort(); clearInterval(poll); stream.close() }
  }, [artifactId, initial, live, readOnly, refresh])
  const save = async (body: unknown) => {
    if (busyRef.current || readOnly) return false
    busyRef.current = true; setBusy(true); setError(''); pending.current = body
    const previousVersion = versionRef.current
    try {
      const result = await transport<{ artifact: ArtifactRecord; change?: { summary: string }; patch?: { summary: string } }>(path, { ...body as object, version: previousVersion })
      versionRef.current = result.artifact.version
      setContent(result.artifact.content as T); setVersion(result.artifact.version); setUndoVersion(previousVersion)
      setSummary(result.change?.summary ?? result.patch?.summary ?? result.artifact.summary); pending.current = undefined; onSaved?.(result.artifact)
      const ops = (body as { ops?: { op: string; a1?: string }[] }).ops
      setChanged(ops?.filter(op => op.op === 'set').map(op => op.a1!) ?? [])
      return true
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'No se pudo guardar.'); return false }
    finally { busyRef.current = false; setBusy(false) }
  }
  const undo = async () => {
    if (!undoVersion || busyRef.current || readOnly) return
    busyRef.current = true; setBusy(true); setError('')
    try {
      const next = await transport<{ artifact: ArtifactRecord; content: T }>(path + '/undo', { version: versionRef.current, restoreVersion: undoVersion })
      setContent(next.content); setVersion(next.artifact.version); setUndoVersion(undefined); setSummary('Cambio deshecho'); setChanged([]); onSaved?.(next.artifact)
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'No se pudo deshacer.') }
    finally { busyRef.current = false; setBusy(false) }
  }
  return { content, version, busy, error, summary, changed, undoVersion, save, undo, request: transport, retry: () => pending.current ? save(pending.current) : refresh() }
}
