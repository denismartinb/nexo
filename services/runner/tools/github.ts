// P20 · Herramienta `github_repo`: GitHub de solo lectura (bandera `github.read`). Repo privado sin acceso ⇒ «Necesito algo».
import { z } from 'zod'
import { define, json } from './types.ts'

export type GitHubRead = { ok: boolean; repo: string; necesita?: 'acceso'; instalar?: string; text?: string } & Record<string, unknown>

export const githubRepo = define({ repo: z.string().trim().min(3).max(300) },
  'Lee un repo de GitHub (solo lectura): visibilidad, último release y las últimas ejecuciones de GitHub Actions por workflow, con la ' +
  'duración de la última y la mediana. repo es «propietario/nombre» o la URL del repo. Si el repo es privado y Nexo no tiene acceso, ' +
  'pide a la persona que se lo dé y espera; no lo sustituyas por otra fuente ni inventes cifras.',
  ({ repo }) => 'Leyendo GitHub: ' + repo.replace(/^https?:\/\/(www\.)?github\.com\//, '').slice(0, 100),
  async ({ github, ask }, { repo }, id) => {
    if (!github) return { error: true, text: 'GitHub no está disponible en esta misión.' }
    const first = await github(repo)
    if (first.necesita !== 'acceso') return { ...json(first), ...(first.ok ? {} : { error: true }) }
    const resolution = await ask(id, { kind: 'blocker', title: `Necesito algo: acceso de lectura al repo ${first.repo} de GitHub.`,
      ...(first.instalar ? { preview: { type: 'link' as const, url: first.instalar, label: 'Dar acceso de solo lectura en GitHub' } } : {}),
      options: [{ id: 'done', label: 'Ya le he dado acceso', style: 'primary' }, { id: 'skip', label: 'Sigue sin ese repo', style: 'secondary' }] })
    if (!resolution) return { ...json({ waiting: true }), waiting: true }
    if (resolution.choice !== 'done') return { ...json({ ...first, decision: 'La persona prefiere seguir sin ese repo. Dilo en el resultado.' }), error: true }
    const again = await github(repo)
    return { ...json(again), ...(again.ok ? {} : { error: true }) }
  })
