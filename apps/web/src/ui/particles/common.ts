import { useEffect, useImperativeHandle, useRef, type CSSProperties, type Ref, type RefObject } from 'react'
export const readToken = (name: string) => typeof document === 'undefined' ? '' : getComputedStyle(document.documentElement).getPropertyValue(name).trim()
export type ParticleZState = 'idle' | 'work' | 'wait';

export interface ParticleZHandle {
  /** Pulso al lanzar o aprobar (avBurst en la fuente). Dura 1,3 s. */
  burst: () => void;
  /** Tecla pulsada en el compositor (avKey): energía = 1 y «escucha» 1400 ms. */
  keystroke: () => void;
}

export interface ParticleZProps {
  /**
   * Tamaño de fuente del glifo en px (fs en la fuente). Escritorio:
   * clamp(150px,17vw,250px) → 244.8 a 1440 px de ancho. Móvil: 118.
   * Se ignora si se pasa `anchorRef` (se lee del elemento ancla).
   */
  size?: number;
  /** Estado global del asistente. */
  state?: ParticleZState;
  /** Letra a dibujar. Se ignora si se pasa `anchorRef`. */
  char?: string;
  /**
   * Modo fiel a la fuente: el canvas ocupa todo su contenedor posicionado y
   * las partículas se centran sobre este elemento (la letra central de la
   * palabra, pintada con color:transparent). Tamaño de fuente y carácter se
   * leen del ancla en cada fotograma, igual que en el prototipo.
   */
  anchorRef?: RefObject<HTMLElement | null>;
  /**
   * Lado del canvas cuadrado en px CSS cuando NO hay `anchorRef`.
   * Por defecto Math.ceil(size * 2).
   */
  canvasSize?: number;
  /** Color de las partículas. Fuente: ZACC = '#FF4A1C'. */
  color?: string;
  /** Componentes RGB del anillo de espera. Fuente: '255,74,28'. */
  waitRgb?: string;
  /** Pila tipográfica con la que se rasteriza el glifo. */
  fontFamily?: string;
  /** Cambiar este valor dispara un pulso (equivale a handle.burst()). */
  burstSignal?: number | string;
  /** Cambiar este valor equivale a handle.keystroke(). */
  typingSignal?: number | string;
  ref?: Ref<ParticleZHandle>;
  className?: string;
  style?: CSSProperties;
}

export const ZACC = () => readToken('--nx-accent');

export const Z_FONT = () => readToken('--nx-font-display');

export const TILTS: readonly [number, number, number] = [-1.05, 0, 1.05];

export const TAU = 6.2832;

export const LISTEN_MS = 1400;

export const Z_BURST_S = 1.3;

export const ORB_BURST_S = 1.4;

export const Z_STILL_TS = 1200;

export const ORB_STILL_TS = 1000;

export interface GlyphPoint {
  x: number;
  y: number;
  z: number;
  k: number;
  a: number;
  ph: number;
}

export function zGlyph(ch: string, fs: number, fam: string): GlyphPoint[] {
  const S = Math.ceil(fs * 1.3);
  if (!ch || !(S > 0)) return [];
  const o = document.createElement('canvas');
  o.width = S;
  o.height = S;
  const x = o.getContext('2d', { willReadFrequently: true });
  if (!x) return [];
  x.fillStyle = readToken('--nx-ink');
  x.font = '600 ' + fs + 'px ' + fam;
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText(ch, S / 2, S / 2);
  const d = x.getImageData(0, 0, S, S).data;
  const step = Math.max(3, Math.round(fs / 34));
  const P: Array<[number, number]> = [];
  let mnx = 1e9;
  let mxx = -1e9;
  let mny = 1e9;
  let mxy = -1e9;
  for (let y = 0; y < S; y += step) {
    for (let xx = 0; xx < S; xx += step) {
      if ((d[(y * S + xx) * 4 + 3] ?? 0) > 140) {
        P.push([xx, y]);
        if (xx < mnx) mnx = xx;
        if (xx > mxx) mxx = xx;
        if (y < mny) mny = y;
        if (y > mxy) mxy = y;
      }
    }
  }
  const cx = (mnx + mxx) / 2;
  const cy = (mny + mxy) / 2;
  return P.map((p, i) => ({
    x: p[0] - cx,
    y: p[1] - cy,
    z: (((i * 9301 + 49297) % 233280) / 233280 - 0.5) * fs * 0.18,
    k: i % 3,
    a: i * 2.399,
    ph: (i * 1.7) % 6.28,
  }));
}

export type DrawFn = (ts: number, still: boolean) => void;

export function onFontsReady(cb: () => void): () => void {
  const fonts: FontFaceSet | undefined = document.fonts;
  if (!fonts) return () => {};
  let alive = true;
  const run = () => {
    if (alive) cb();
  };
  void fonts.ready.then(run);
  fonts.addEventListener('loadingdone', run);
  return () => {
    alive = false;
    fonts.removeEventListener('loadingdone', run);
  };
}

export interface ZSim {
  pts: GlyphPoint[];
  key: string;
  m: number; // 0→1 mezcla hacia las órbitas de «work»
  l: number; // 0→1 mezcla de «escucha»
  energy: number;
  lastKey: number;
  burst: number;
}

export type ParticleOrbState = 'idle' | 'work' | 'wait' | 'listen';

export interface ParticleOrbHandle {
  burst: () => void;
  keystroke: () => void;
}

export interface ParticleOrbProps {
  /**
   * Lado en px CSS. Usos en Brisa: 22 (cabecera del chat), 30 (junto a la
   * respuesta, escritorio), 20 (nota del lienzo, escritorio).
   */
  size?: number;
  /** Nº de partículas. Fuente: 40 para 22 px, 56 para 30 px, 36 para 20 px. */
  count?: number;
  state?: ParticleOrbState;
  /** Fuente: '#FF4A1C' (cabecera y chat) o '#141414' (nota del lienzo). */
  color?: string;
  /** RGB del anillo de espera. Fuente: '255,74,28'; por defecto del motor '194,106,0'. */
  haloRgb?: string;
  burstSignal?: number | string;
  typingSignal?: number | string;
  ref?: Ref<ParticleOrbHandle>;
  className?: string;
  style?: CSSProperties;
}

export interface OrbPoint {
  s: [number, number, number];
  k: number;
  a: number;
  ph: number;
}

export function fib(n: number): OrbPoint[] {
  const pts: OrbPoint[] = [];
  const ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = 1 - (2 * (i + 0.5)) / n;
    const r = Math.sqrt(1 - y * y);
    const th = ga * i;
    pts.push({
      s: [Math.cos(th) * r, y, Math.sin(th) * r],
      k: i % 3,
      a: (i / n) * Math.PI * 6 + (i % 3),
      ph: (i * 2.399) % 6.283,
    });
  }
  return pts;
}

export interface OrbSim {
  pts: OrbPoint[];
  n: number;
  m: number;
  l: number;
  energy: number;
  burst: number;
}
