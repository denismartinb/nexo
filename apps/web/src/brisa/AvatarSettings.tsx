import { useState } from 'react'
import { prepareAvatar } from './avatar-photo'
import type { useProfileAvatar } from './use-profile-avatar'

export function AvatarSettings({ avatar }: { avatar: ReturnType<typeof useProfileAvatar> }) {
  const [pending, setPending] = useState(false), [error, setError] = useState(''), [status, setStatus] = useState('')
  async function update(file: File | null) {
    setPending(true); setError(''); setStatus('')
    try {
      await avatar.save(file ? await prepareAvatar(file) : null)
      setStatus(file ? 'Foto guardada.' : 'Foto eliminada.')
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'No se pudo actualizar la foto.') }
    finally { setPending(false) }
  }
  return <section className="surface stack"><h3>Foto de perfil</h3>
    <p>Elige una imagen JPEG, PNG o WebP de hasta 5 MiB. Se recortará al centro.</p>
    <label className="field"><span>Subir foto de perfil</span><input type="file" accept="image/jpeg,image/png,image/webp"
      disabled={pending || avatar.pending} onChange={event => {
        const file = event.currentTarget.files?.[0]
        event.currentTarget.value = ''
        if (file) void update(file)
      }} /></label>
    {avatar.photo && <button className="button secondary" type="button" disabled={pending} onClick={() => void update(null)}>Quitar foto</button>}
    {avatar.unavailable && !error && <p role="alert">No se pudo leer la foto de perfil.</p>}
    {error && <p role="alert">{error}</p>}{status && <p role="status">{status}</p>}
  </section>
}
