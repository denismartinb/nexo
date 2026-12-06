import { useEffect, useImperativeHandle, useRef, type CSSProperties, type Ref, type RefObject } from 'react'
import { ParticleZState, ParticleZHandle, ParticleZProps, ZACC, Z_FONT, TILTS, TAU, LISTEN_MS, Z_BURST_S, ORB_BURST_S, Z_STILL_TS, ORB_STILL_TS, GlyphPoint, zGlyph, DrawFn, onFontsReady, ZSim, ParticleOrbState, ParticleOrbHandle, ParticleOrbProps, OrbPoint, fib, OrbSim, readToken } from './common'
import { useFrameLoop } from './useFrameLoop'

export function ParticleZ({
  size = 244.8,
  state = 'idle',
  char = 'Z',
  anchorRef,
  canvasSize,
  color = ZACC(),
  waitRgb = readToken('--nx-accent-rgb'),
  fontFamily = Z_FONT(),
  burstSignal,
  typingSignal,
  ref,
  className,
  style,
}: ParticleZProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sim = useRef<ZSim>({
    pts: [],
    key: '',
    m: 0,
    l: 0,
    energy: 0,
    lastKey: -1e9,
    burst: -1e9,
  });
  const side = canvasSize ?? Math.ceil(size * 2);

  const drawRef = useRef<DrawFn>(() => {});
  const redrawRef = useFrameLoop(drawRef, Z_STILL_TS, canvasRef);

  useImperativeHandle(
    ref,
    () => ({
      burst: () => {
        sim.current.burst = performance.now();
      },
      keystroke: () => {
        sim.current.energy = 1;
        sim.current.lastKey = performance.now();
      },
    }),
    [],
  );

  const prevBurst = useRef(burstSignal);
  const prevTyping = useRef(typingSignal);

  useEffect(() => {
    if (prevBurst.current !== burstSignal) {
      prevBurst.current = burstSignal;
      sim.current.burst = performance.now();
    }
    if (prevTyping.current !== typingSignal) {
      prevTyping.current = typingSignal;
      sim.current.energy = 1;
      sim.current.lastKey = performance.now();
    }

    drawRef.current = (ts, still) => {
      const Z = sim.current;
      const el = canvasRef.current;
      if (!el || !el.isConnected) return;
      const dpr = window.devicePixelRatio || 1;

      let W: number;
      let H: number;
      let cx: number;
      let cy: number;
      let fs: number;
      let ch: string;
      const L = anchorRef?.current ?? null;
      if (anchorRef) {
        // Igual que la fuente: canvas = caja del padre; centro = centro de la letra.
        const par = el.parentElement;
        if (!L || !L.isConnected || !par) return;
        const pr = par.getBoundingClientRect();
        W = Math.round(pr.width);
        H = Math.round(pr.height);
        const lr = L.getBoundingClientRect();
        fs = parseFloat(getComputedStyle(L).fontSize);
        ch = (L.textContent || '').trim();
        cx = lr.left - pr.left + lr.width / 2;
        cy = lr.top - pr.top + lr.height / 2;
      } else {
        // DESVIACIÓN: modo autónomo, canvas cuadrado propio con el glifo centrado.
        W = side;
        H = side;
        fs = size;
        ch = char;
        cx = W / 2;
        cy = H / 2;
      }
      if (!(fs > 0)) return;

      if (el.width !== Math.round(W * dpr) || el.height !== Math.round(H * dpr)) {
        el.width = Math.round(W * dpr);
        el.height = Math.round(H * dpr);
      }
      const ctx = el.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, W, H);

      const t = ts / 1000;
      const mode = state;
      const listen = ts - Z.lastKey < LISTEN_MS && !still;
      // DESVIACIÓN: en la fuente energy decae en el bucle de los orbes (avStart);
      // aquí decae en este mismo bucle, con el mismo factor por fotograma.
      if (!still) Z.energy *= 0.95;
      Z.m += ((mode === 'work' ? 1 : 0) - Z.m) * (still ? 1 : 0.05);
      Z.l += ((listen ? 1 : 0) - Z.l) * (still ? 1 : 0.12);
      const since = (ts - Z.burst) / 1000;
      const burst =
        !still && since >= 0 && since < Z_BURST_S
          ? Math.sin((since / Z_BURST_S) * Math.PI) * (1 - since / Z_BURST_S)
          : 0;

      if (mode === 'wait') {
        const p = (Math.sin(t * 2.4) + 1) / 2;
        ctx.beginPath();
        ctx.arc(cx, cy, fs * (0.6 + p * 0.04), 0, TAU);
        ctx.strokeStyle = 'rgba(' + waitRgb + ',' + (0.25 + p * 0.4).toFixed(3) + ')';
        ctx.lineWidth = Math.max(1.5, fs / 90);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx, cy, fs * (0.68 + p * 0.08), 0, TAU);
        ctx.strokeStyle = 'rgba(' + waitRgb + ',' + (0.12 * (1 - p)).toFixed(3) + ')';
        ctx.stroke();
      }

      const key = ch + '|' + Math.round(fs) + '|' + fontFamily;
      if (Z.key !== key) {
        Z.pts = zGlyph(ch, fs, fontFamily);
        Z.key = key;
      }

      const rotY = Math.sin(t * 0.5) * 0.28 + Z.m * t * 1.1;
      const cyR = Math.cos(rotY);
      const syR = Math.sin(rotY);
      const out: Array<[number, number, number, number, number]> = [];

      for (const p of Z.pts) {
        let x = p.x;
        let y = p.y;
        let z = p.z;
        const rip = 1 + Z.l * (0.05 + Z.energy * 0.08) * Math.sin((y / fs) * 12 - t * 9 + p.ph);
        x *= rip;
        y *= rip;

        // sub === 'brisa'
        const br = (Math.sin(t * 1.3 - (p.y / fs) * 2.6) + 1) / 2;
        const amp = fs * (0.004 + 0.009 * br) * (1 - Z.m);
        x += Math.sin(t * 1.1 + p.ph) * amp;
        y += Math.cos(t * 0.85 + p.ph * 1.3) * amp;
        z += (Math.sin(t * 0.6 + p.ph * 0.7) * 0.03 + br * 0.03) * fs;
        const sm = 1 + 0.1 * Math.sin(t * 2 + p.ph) + 0.12 * br;
        const am = 0.06 * Math.sin(t * 1.3 + p.ph * 2) + 0.08 * br;

        // Destino en modo «work»: tres órbitas inclinadas; la central gira al revés.
        const a = p.a + t * (1.4 + p.k * 0.4) * (p.k === 1 ? -1 : 1);
        const R = fs * (0.5 + p.k * 0.08);
        const rx = Math.cos(a) * R;
        const rz0 = Math.sin(a) * R;
        const tt = TILTS[p.k % 3] ?? 0;
        const ry = -rz0 * Math.sin(tt);
        const rz = rz0 * Math.cos(tt);
        x += (rx - x) * Z.m;
        y += (ry - y) * Z.m;
        z += (rz - z) * Z.m;

        const X = x * cyR + z * syR;
        const ZZ = -x * syR + z * cyR;
        const s = (1 + burst * 0.35) * (1 / (1 - ZZ / (fs * 3)));
        out.push([cx + X * s, cy + y * s, ZZ, sm, am]);
      }

      out.sort((p, q) => p[2] - q[2]);
      const base = Math.max(1, fs / 72);
      ctx.fillStyle = color;
      for (const q of out) {
        const d = Math.max(0, Math.min(1, q[2] / (fs * 0.6) + 0.5));
        ctx.globalAlpha = Math.max(0.15, Math.min(1, 0.35 + 0.65 * d + q[4]));
        ctx.beginPath();
        ctx.arc(q[0], q[1], base * (0.7 + d * 0.7) * q[3], 0, TAU);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
    };

    // Con reduced-motion no hay bucle: repinta el fotograma estático tras cada render.
    redrawRef.current();
  });

  useEffect(() => {
    // DESVIACIÓN: la fuente cachea los puntos por «carácter|fs» y, si Inter Tight
    // llega después del primer fotograma, se queda con el glifo de la fuente de
    // reserva. Aquí se regenera cuando las fuentes están listas.
    const offFonts = onFontsReady(() => {
      sim.current.key = '';
      redrawRef.current();
    });
    // En modo ancla, repinta el fotograma estático si cambia la caja del padre.
    const par = canvasRef.current?.parentElement ?? null;
    let ro: ResizeObserver | null = null;
    if (anchorRef && par && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => redrawRef.current());
      ro.observe(par);
    }
    return () => {
      offFonts();
      ro?.disconnect();
    };
  }, [anchorRef, redrawRef]);

  const base: CSSProperties = anchorRef
    ? // Estilo del canvas en la fuente (escritorio): absolute; left/top 0; 100%×100%; sin eventos.
      { position: 'absolute', left: 0, top: 0, width: '100%', height: '100%', pointerEvents: 'none' }
    : { width: side, height: side, display: 'block', pointerEvents: 'none' };

  return <canvas ref={canvasRef} aria-hidden="true" className={className} style={{ ...base, ...style }} />;
}
