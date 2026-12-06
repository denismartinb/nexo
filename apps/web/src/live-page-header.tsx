import { type ReactNode } from 'react'

export function LivePageHeader({ eyebrow, title, subtitle, action }: { eyebrow: string; title: string; subtitle: string; action?: ReactNode }) {
  return <header className="nx-page-header">
    <p className="eyebrow">{eyebrow}</p><h1>{title}</h1><p>{subtitle}</p>{action}
  </header>
}
