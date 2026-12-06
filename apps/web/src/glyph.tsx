import type { ReactNode } from 'react'

const art = {
  nexo: ['M12 2.5 21.5 8v8L12 21.5 2.5 16V8Z', 'M6 9.5 12 6l6 3.5-6 3.5Z', 'M6 9.5v5l6 3.5 6-3.5v-5M12 13v5'],
  home: ['M3 10.5 12 3l9 7.5V21H3Z', 'M9 21v-7h6v7Z', 'M3 10.5 12 3l9 7.5'],
  mission: ['m12 2 10 5.5L12 13 2 7.5Z', 'm2 12 10 5.5L22 12M2 16.5 12 22l10-5.5', 'm12 5 4.5 2.5L12 10 7.5 7.5Z'],
  attention: ['M5 15c2-1.6 1.5-4 1.5-5a5.5 5.5 0 0 1 11 0c0 1-.5 3.4 1.5 5l1 2H4Z', 'M9.5 20a3 3 0 0 0 5 0M12 4.5V2.7', 'M20 4v4m-2-2h4'],
  automation: ['m13.5 2-9 11H11l-.5 9 9-12H13Z', 'M3 5v4M1 7h4M21 16v4m-2-2h4', 'm13.5 2-9 11H11'],
  channels: ['M4 4h16v12H10l-6 4Z', 'M8 9h8m-8 3h5', 'M17 17h4v-5'],
  whatsapp: ['M12 3a9 9 0 0 0-8.4 12.2L2.5 21l5.8-1.2A9 9 0 1 0 12 3Z', 'M8 7.5c-2.3 2.5 3.5 8.3 6 8.3 1.5 0 2.1-1 2-2l-2.7-1.4-1 1c-1.4-.5-2.5-1.7-3-3.1l.8-1Z', 'M17 6.5l1 1'],
  telegram: ['m2 10 19-7-4.5 18-5.3-5.1-3 3 .3-5.4Z', 'm8.5 13.5 8-6m-5.3 8.4 5.3-8.4', 'm16 19 2-8'],
  email: ['M3 5h18v14H3Z', 'm3 6 9 7 9-7', 'm3 18 6-6m12 6-6-6'],
  slack: ['M7 3h3v7H7ZM14 14h3v7h-3ZM14 7h7v3h-7ZM3 14h7v3H3Z', 'M14 3h3v2h-3ZM19 14h2v3h-2ZM7 19h3v2H7ZM3 7h2v3H3Z', 'M11 11h2v2h-2Z'],
  activity: ['M2.5 4h19v16h-19Z', 'M5 12h4l2-5 3 10 2-5h3', 'M3 20h18'],
  settings: ['M3 6h18M3 12h18M3 18h18', 'M7 3.5v5m10 1v5m-7 1v5', 'M5 6h4m6 6h4m-11 6h4'],
  agenda: ['M3 5h18v16H3Z', 'M7 3v4m10-4v4M3 9h18', 'M8 13h3v3H8Zm5 0h3m-3 3h3'],
  target: ['M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Z', 'M12 6a6 6 0 1 0 6 6M12 12l8-8', 'M18 4h2v2'],
  clock: ['M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Z', 'M12 6v6l4 2', 'M12 2v2m0 16v2'],
  check: ['M12 2a10 10 0 1 0 10 10A10 10 0 0 0 12 2Z', 'm7 12 3 3 7-7', 'M12 2v2'],
} satisfies Record<string, [string, string, string]>

export type GlyphName = keyof typeof art

export function Glyph({ name, size = 22 }: { name: GlyphName; size?: number }) {
  const [shape, detail, accent] = art[name]
  return <svg className="glyph" width={size} height={size} viewBox="0 0 24 24" fill="none" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path className="glyph-shape" d={shape} />
    <path stroke="currentColor" d={detail} />
    <path className="glyph-accent" d={accent} />
  </svg>
}

export function IconTile({ children, tone = '' }: { children: ReactNode; tone?: string }) {
  return <span className={'over-icon icon-tile ' + tone}>{children}</span>
}
