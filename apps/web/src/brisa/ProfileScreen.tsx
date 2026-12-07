import { lazy, Suspense, useRef, useState, type ComponentProps } from 'react'
import { ArrowLeft, Camera, Check, Moon, Sun, Monitor } from 'lucide-react'
import { ProfileAvatar } from '../ui/ProfileAvatar'
import { BottomSheet } from '../ui/BottomSheet'
import { copy } from '../copy/es'
import { prepareAvatar } from './avatar-photo'
import type { Settings as SettingsComponent } from './Settings'
import s from './ProfileScreen.module.css'

const Settings = lazy(() => import('./Settings').then(module => ({ default: module.Settings })))
export function ProfileScreen({ close, ...props }: ComponentProps<typeof SettingsComponent> & { close: () => void }) {
  const { avatar, theme } = props
  const [editing, setEditing] = useState(false), [photoSheet, setPhotoSheet] = useState(false)
  const [name, setName] = useState(''), [photoBusy, setPhotoBusy] = useState(false), [error, setError] = useState('')
  const upload = useRef<HTMLInputElement>(null)
  async function photo(file: File | null) {
    setPhotoBusy(true); setError(''); setPhotoSheet(false)
    try { await avatar.save(file ? await prepareAvatar(file) : null) }
    catch (reason) { setError(reason instanceof Error ? reason.message : 'No se ha podido guardar la foto.') }
    finally { setPhotoBusy(false) }
  }
  return <main className={s.page}>
    <header className={s.header}><button className="glass nx-icon-button" onClick={close} aria-label="Volver a Inicio"><ArrowLeft size={18} /></button><h1>{copy.v21.profile}</h1><span /></header>
    <section className={s.identity} aria-label="Tu perfil">
      <div className={s.avatar}><ProfileAvatar className={s.photo} initials={avatar.initials} photo={avatar.photo} onClick={() => setPhotoSheet(true)} />
        <button className={s.camera} aria-label="Cambiar foto de perfil" disabled={photoBusy} onClick={() => setPhotoSheet(true)}><Camera size={14} /></button></div>
      {editing ? <form onSubmit={event => { event.preventDefault(); if (name.trim()) { void theme.changeProfile({ displayName: name.trim() }); setEditing(false) } }}>
        <input aria-label="Nombre" value={name} maxLength={40} autoFocus onChange={event => setName(event.target.value)} />
        <button className="nx-icon-button" aria-label="Guardar nombre" disabled={!name.trim() || theme.pending}><Check size={18} /></button>
        <button type="button" onClick={() => setEditing(false)}>Cancelar</button>
      </form> : <button className={s.name} disabled={theme.loading || theme.pending} onClick={() => { setName(theme.displayName ?? theme.firstName ?? ''); setEditing(true) }}>{theme.displayName ?? theme.firstName ?? 'Tu nombre'} <span aria-hidden="true">⌄</span></button>}
      <button className={s.textButton} disabled={photoBusy} onClick={() => setPhotoSheet(true)}>{photoBusy ? 'Guardando foto…' : copy.v21.changePhoto}</button>
      <input ref={upload} type="file" className="sr-only" tabIndex={-1} accept="image/jpeg,image/png,image/webp" aria-label="Subir foto de perfil" onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void photo(file) }} />
      {error && <p role="alert">{error}</p>}{avatar.unavailable && <p role="alert">No he podido leer tu foto.</p>}
    </section>
    <section className={s.appearance} aria-labelledby="appearance-title">
      <header><h2 id="appearance-title">{copy.v21.appearance}</h2><span>{copy.v21.interfaceColor}</span></header>
      <div className={s.palettes} role="group" aria-label="Paleta de color">{(['brisa', 'grafito', 'musgo'] as const).map((palette, index) =>
        <button key={palette} aria-pressed={theme.palette === palette} disabled={theme.pending || theme.loading || theme.unavailable} onClick={() => void theme.changeProfile({ palette })}>
          <span className={s.swatch} data-palette={palette}><i /><i /><i /><i /><i /><i />{theme.palette === palette && <Check size={13} />}</span>
          <strong>{['Brisa', 'Grafito', 'Musgo'][index]}</strong></button>)}</div>
      <div className={s.modeRow}><span>{copy.v21.mode}</span><div className={s.modes} role="group" aria-label="Modo de apariencia">{(['system', 'light', 'dark'] as const).map((value, index) => {
        const Icon = [Monitor, Sun, Moon][index]
        return <button key={value} aria-pressed={theme.choice === value} disabled={theme.pending || theme.loading || theme.unavailable} onClick={() => void theme.change(value)}>{Icon && <Icon size={13} />}{['Sistema', 'Claro', 'Oscuro'][index]}</button>
      })}</div></div>
      {theme.error && <p role="alert">{theme.error}</p>}{theme.unavailable && <button onClick={theme.retry}>Reintentar preferencias</button>}
    </section>
    <Suspense fallback={<div className="sk" role="status" aria-label="Abriendo ajustes" />}><Settings {...props} /></Suspense>
    <footer className={s.footer}>Nexo · Tu espacio, a tu manera</footer>
    <BottomSheet open={photoSheet} close={() => setPhotoSheet(false)} title="Foto de perfil">
      <button className="nx-sheet-action" onClick={() => upload.current?.click()}>Elegir foto</button>
      {avatar.photo && <button className="nx-sheet-action" onClick={() => void photo(null)}>Quitar foto</button>}
    </BottomSheet>
  </main>
}
