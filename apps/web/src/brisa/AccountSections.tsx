import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { optionalRequest, request, sessionUserKey } from '../client'
import { NotificationSettings } from './MissionNotifications'
import { AccountData } from './AccountData'
import { MemoryReviewSettings } from './MemoryReview'
import { Usage } from './Usage'

export function AccountSections() {
  const prefix = ['brisa', sessionUserKey()]
  const account = useQuery({ queryKey: [...prefix, 'preferences'], queryFn: () => request<{ memory: string }>('me/preferences') })
  const budget = useQuery({ queryKey: [...prefix, 'budget'], queryFn: () => request<{ monthlyFallbackCents: number }>('me/budget') })
  const accountStatus = useQuery({ queryKey: [...prefix, 'account-status'],
    queryFn: async ({ signal }) => await optionalRequest<{ deleting: boolean }>('me/account-status', { signal }) ?? null })
  const [memory, setMemory] = useState<string>()
  const [message, setMessage] = useState('')
  const [exporting, setExporting] = useState(false)
  const [saving, setSaving] = useState(false)
  const [exportError, setExportError] = useState('')
  const [deleted, setDeleted] = useState(false)
  const memoryCapability = useQuery({ queryKey: [...prefix, 'memory'],
    queryFn: async ({ signal }) => await optionalRequest<unknown[]>('me/memory', { signal }) ?? null })
  async function save(value: string) {
    setSaving(true); setMessage('')
    try {
      const saved = await request<{ memory: string }>('me/preferences', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ memory: value }) })
      setMemory(saved.memory)
      setMessage(value ? 'Preferencias guardadas.' : 'Memoria borrada para encargos nuevos.')
    } catch { setMessage('No he podido guardar los cambios. Inténtalo de nuevo.') }
    finally { setSaving(false) }
  }
  async function download() {
    setExporting(true); setExportError('')
    try {
      const missions = []
      let cursor: string | null = null
      do {
        const page: { missions: unknown[]; nextCursor: string | null } = await request('timeline?limit=50' + (cursor ? '&before=' + encodeURIComponent(cursor) : ''))
        missions.push(...page.missions)
        cursor = page.nextCursor
      } while (cursor)
      const url = URL.createObjectURL(new Blob([JSON.stringify({ missions }, null, 2)], { type: 'application/json' }))
      const link = document.createElement('a')
      link.href = url; link.download = 'nexo-encargos.json'; link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch { setExportError('No he podido exportar los encargos.') }
    finally { setExporting(false) }
  }
  return <>
    <section className="surface stack"><h3>Uso y límites</h3>
      <p>{budget.data ? budget.data.monthlyFallbackCents
        ? 'Si tu cuenta personal no está disponible, Nexo puede atender tus encargos hasta el límite compartido mensual de ' + (budget.data.monthlyFallbackCents / 100).toLocaleString('es-ES', { style: 'currency', currency: 'USD' }) + '.'
        : 'Si tu cuenta personal no está disponible, no se activará un servicio de pago automáticamente.'
        : budget.isError ? 'No he podido consultar el límite de uso.' : 'Consultando el límite de uso…'}</p>
      <p>No se mide el consumo de tu suscripción desde Nexo.</p>
    </section>
    <Usage />
    <MemoryReviewSettings />
    {memoryCapability.data === null && <section className="surface stack"><h3>Memoria</h3>
      {account.data ? <><label className="field">Preferencias para encargos nuevos
        <textarea rows={3} maxLength={1500} disabled={saving} value={memory ?? account.data.memory} onChange={event => setMemory(event.target.value)} /></label>
        <div className="inline"><button className="button primary" disabled={saving || memory === undefined} onClick={() => void save(memory ?? '')}>Guardar memoria</button>
          <button className="button secondary" disabled={saving} onClick={() => void save('')}>Borrar memoria</button></div></>
        : <p>{account.isError ? 'No he podido leer tu memoria.' : 'Abriendo tu memoria…'}</p>}
      {message && <p role="status">{message}</p>}
    </section>}
    <NotificationSettings />
    <section className="surface stack"><h3>Reglas de aprobación</h3>
      <p>Las acciones con coste, publicación, datos personales o pasos irreversibles necesitan tu aprobación. La calidad del modelo no cambia esta regla.</p>
    </section>
    {accountStatus.data === null && <section className="surface stack"><h3>Datos</h3>
      <p>Descarga el historial de encargos y conversaciones. El archivo no contiene credenciales ni adjuntos completos.</p>
      <button className="button secondary" disabled={exporting} onClick={() => void download()}>Exportar encargos</button>
      {exportError && <p role="alert">{exportError}</p>}
    </section>}
    {deleted ? <p role="status">Tu cuenta se ha borrado.</p> : accountStatus.data &&
      <AccountData retryOnly={accountStatus.data.deleting} deleted={() => setDeleted(true)} />}
    <section className="surface stack"><h3>Cerrar sesión</h3>
      <p>Google gestiona el acceso a Nexo. Al cerrar sesión, tendrás que volver a identificarte.</p>
      <a className="button secondary" href="/?_gcp_iap_clear_login_cookie">Cerrar sesión</a>
    </section>
  </>
}
