import { useEffect, useRef, useState } from 'react'

type Recognition = {
  lang: string; continuous: boolean; onend: (() => void) | null; onerror: (() => void) | null;
  onresult: ((event: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  start(): void; stop(): void; abort(): void;
}
const browser = window as Window & {
  SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition;
}

export function useDictation(append: (text: string) => void) {
  const SpeechRecognition = browser.SpeechRecognition ?? browser.webkitSpeechRecognition
  const active = useRef<Recognition | null>(null)
  const onText = useRef(append)
  onText.current = append
  const [recording, setRecording] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => () => {
    if (active.current) {
      active.current.onend = active.current.onerror = active.current.onresult = null
      active.current.abort()
      active.current = null
    }
  }, [])
  function toggle() {
    if (active.current) { active.current.stop(); return }
    if (!SpeechRecognition) return
    const recognition = new SpeechRecognition()
    active.current = recognition
    recognition.lang = 'es-ES'
    recognition.continuous = true
    const finish = () => { active.current = null; setRecording(false) }
    recognition.onend = finish
    recognition.onerror = () => { setError('No se pudo usar el micrófono.'); finish() }
    recognition.onresult = ({ results, resultIndex }) => {
      const text = Array.from(results).slice(resultIndex).map(result => result[0].transcript).join(' ').trim()
      if (text) onText.current(text)
    }
    try { setError(''); recognition.start(); setRecording(true) }
    catch { recognition.onerror() }
  }
  return { supported: !!SpeechRecognition, recording, error, toggle }
}
