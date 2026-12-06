import { sessionUserKey } from '../client'

export function preference<T extends string>(name: string, choices: readonly T[], fallback: T): T {
  try {
    const saved = localStorage.getItem('nexo.brisa.' + sessionUserKey() + '.' + name)
    return choices.find(value => value === saved) ?? fallback
  } catch { return fallback }
}

export function savePreference(name: string, value: string) {
  try { localStorage.setItem('nexo.brisa.' + sessionUserKey() + '.' + name, value) }
  catch { /* Las preferencias no impiden trabajar en navegación privada. */ }
}
