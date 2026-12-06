import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { copy } from '../copy/es'
import { useDictation } from './use-dictation'
import s from './Composer.module.css'

export function Composer({ value, onChange, onSubmit, busy = false, chat = false, typing, ready = true, files, onFiles }: {
  value: string; onChange: (value: string) => void; onSubmit: () => void; busy?: boolean; chat?: boolean;
  typing?: () => void; ready?: boolean; files?: File[]; onFiles?: (files: File[]) => void;
}) {
  const input = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const [fileError, setFileError] = useState('')
  const dictation = useDictation(text => { onChange((value.trimEnd() + (value.trim() ? ' ' : '') + text).slice(0, 2000)); typing?.() })
  function addFiles(picked: FileList) {
    const next = [...files ?? [], ...Array.from(picked)]
    if (next.length > 5 || next.reduce((sum, file) => sum + file.size, 0) > 70 * 1024 ||
      next.some(file => !file.size || !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,95}\.(?:pdf|png|jpe?g|gif|webp|xlsx?|ods|csv|tsv|txt|md)$/i.test(file.name)) ||
      new Set(next.map(file => file.name.toLowerCase())).size !== next.length) {
      setFileError('Usa hasta 5 archivos distintos (70 KB en total), con nombres simples y formato PDF, imagen, hoja o texto.')
      return
    }
    setFileError(''); onFiles?.(next)
  }
  const [placeholder, setPlaceholder] = useState(0)
  const [mobile, setMobile] = useState(() => matchMedia('(max-width:767px)').matches)
  useEffect(() => {
    const media = matchMedia('(max-width:767px)')
    const change = () => setMobile(media.matches)
    media.addEventListener('change', change)
    return () => media.removeEventListener('change', change)
  }, [])
  useEffect(() => {
    if (chat || value || mobile) return
    const timer = window.setInterval(() => setPlaceholder(index => (index + 1) % copy.presets.length), 3200)
    return () => window.clearInterval(timer)
  }, [chat, value, mobile])
  useLayoutEffect(() => {
    const element = input.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = value ? Math.min(element.scrollHeight, parseFloat(getComputedStyle(element).maxHeight) || element.scrollHeight) + 'px' : getComputedStyle(element).lineHeight
  }, [value])
  return <><form className={`${s.composer} ${chat ? s.chat : s.home}`} aria-label={chat ? 'Responder a Nexo' : 'Nuevo encargo'}
    onSubmit={event => { event.preventDefault(); if (!busy && ready && value.trim()) onSubmit() }}>
    <label className="sr-only" htmlFor={chat ? 'chat-goal' : 'goal'}>{copy.ask}</label>
    <textarea id={chat ? 'chat-goal' : 'goal'} ref={input} rows={1} maxLength={2000} value={value}
      placeholder={chat ? copy.reply : mobile ? copy.ask + '…' : copy.presets[placeholder].text + '…'}
      onChange={event => { onChange(event.target.value); typing?.() }}
      onKeyDown={event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
          event.preventDefault(); event.currentTarget.form?.requestSubmit()
        }
      }} />
    {onFiles && <><input hidden ref={picker} type="file" multiple accept=".pdf,.png,.jpg,.jpeg,.gif,.webp,.xlsx,.xls,.ods,.csv,.tsv,.txt,.md"
      onChange={event => { if (event.target.files) addFiles(event.target.files); event.target.value = '' }} />
      <button className={s.tool} type="button" disabled={busy} aria-label="Adjuntar archivos" title="Adjuntar archivos al workspace" onClick={() => picker.current?.click()}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 13l6-6a2 2 0 0 1 3 3l-8 8a4 4 0 0 1-6-6l9-9a6 6 0 0 1 9 8l-9 9" /></svg>
      </button></>}
    {dictation.supported && <button className={s.tool} type="button" disabled={busy} aria-label="Dictar mensaje" title="Dictar mensaje" aria-pressed={dictation.recording} onClick={dictation.toggle}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="2" width="6" height="13" rx="3" /><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3" /></svg>
    </button>}
    <button type="submit" disabled={busy || !ready || !value.trim()} aria-label={copy.send} aria-busy={busy}>
      <span>{busy ? 'Pidiendo…' : copy.send}</span><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6" /></svg>
    </button>
  </form>{(fileError || dictation.error) && <p role="alert">{fileError || dictation.error}</p>}
    {!!files?.length && <ul className={s.files} aria-label="Adjuntos">{files.map(file => <li key={file.name}>{file.name}
      <button disabled={busy} type="button" aria-label={'Quitar ' + file.name} onClick={() => { setFileError(''); onFiles?.(files.filter(item => item !== file)) }}>×</button>
    </li>)}</ul>}</>
}
