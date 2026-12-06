import { useEffect, useImperativeHandle, useRef, type CSSProperties, type Ref, type RefObject } from 'react'
import { ParticleZState, ParticleZHandle, ParticleZProps, ZACC, Z_FONT, TILTS, TAU, LISTEN_MS, Z_BURST_S, ORB_BURST_S, Z_STILL_TS, ORB_STILL_TS, GlyphPoint, zGlyph, DrawFn, onFontsReady, ZSim, ParticleOrbState, ParticleOrbHandle, ParticleOrbProps, OrbPoint, fib, OrbSim, readToken } from './common'
import { useFrameLoop } from './useFrameLoop'
import { useThemePalette } from './useThemePalette'

export function ParticleOrb({
  size = 30,
  count = 56,
  state = 'idle',
  color,
  burstSignal,
  typingSignal,
  ref,
  className,
  style,
}: ParticleOrbProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sim = useRef<OrbSim>({ pts: [], n: -1, m: 0, l: 0, energy: 0, burst: -1e9 });
  const drawRef = useRef<DrawFn>(() => {});
  const redrawRef = useFrameLoop(drawRef, ORB_STILL_TS, canvasRef);
  const palette = useThemePalette(redrawRef)

  useImperativeHandle(
    ref,
    () => ({
      burst: () => {
        sim.current.burst = performance.now();
      },
      keystroke: () => {
        sim.current.energy = 1;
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
    }

    drawRef.current = (ts, still) => {
      const cv = sim.current;
      const el = canvasRef.current;
      if (!el || !el.isConnected) return;
      if (cv.n !== count) {
        cv.pts = fib(count);
        cv.n = count;
      }
      const dpr = window.devicePixelRatio || 1;
      const S = size;
      if (el.width !== Math.round(S * dpr)) {
        el.width = Math.round(S * dpr);
        el.height = Math.round(S * dpr);
      }
      const ctx = el.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, S, S);
      const t = ts / 1000;
      const mode = state;

      if (!still) cv.energy *= 0.95;
      const k1 = still ? 1 : 0.06;
      cv.m += ((mode === 'work' ? 1 : 0) - cv.m) * k1;
      cv.l += ((mode === 'listen' ? 1 : 0) - cv.l) * (still ? 1 : 0.12);
      const m = cv.m;
      const l = cv.l;
      const since = (ts - cv.burst) / 1000;
      const burst =
        !still && since >= 0 && since < ORB_BURST_S
          ? Math.sin((since / ORB_BURST_S) * Math.PI) * (1 - since / ORB_BURST_S)
          : 0;
      const R = S * 0.34 * (1 + 0.035 * Math.sin(t * 1.3) + burst * 0.4);
      const rotY = t * (0.22 + m * 0.8 + l * 0.5);
      const rotX = 0.38 + 0.1 * Math.sin(t * 0.4);
      const cy = Math.cos(rotY);
      const sy = Math.sin(rotY);
      const cx = Math.cos(rotX);
      const sx = Math.sin(rotX);

      if (mode === 'wait') {
        const p = (Math.sin(t * 2.2) + 1) / 2;
        ctx.beginPath();
        ctx.arc(S / 2, S / 2, S * 0.44 + p * S * 0.025, 0, TAU);
        ctx.strokeStyle = palette.current.halo;
        ctx.globalAlpha = 0.22 + p * 0.3;
        ctx.lineWidth = Math.max(1, S / 80);
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      const pr: Array<[number, number, number]> = [];
      for (const p of cv.pts) {
        let x = p.s[0];
        let y = p.s[1];
        let z = p.s[2];
        const rip = 1 + l * (0.07 + cv.energy * 0.13) * Math.sin(y * 7 - t * 9 + p.ph * 0.3);
        x *= rip;
        y *= rip;
        z *= rip;
        const a = p.a + t * (1.5 + p.k * 0.45) * (p.k === 1 ? -1 : 1);
        const rx = Math.cos(a) * 1.08;
        const rz0 = Math.sin(a) * 1.08;
        const tt = TILTS[p.k % 3] ?? 0;
        const ry = -rz0 * Math.sin(tt);
        const rz = rz0 * Math.cos(tt);
        x += (rx - x) * m;
        y += (ry - y) * m;
        z += (rz - z) * m;
        const X = x * cy + z * sy;
        let Zr = -x * sy + z * cy;
        const Y = y * cx - Zr * sx;
        Zr = y * sx + Zr * cx;
        const ps = 1.45 / (1.9 - Zr * 0.6);
        pr.push([S / 2 + X * R * ps, S / 2 + Y * R * ps, Zr]);
      }
      pr.sort((p, q) => p[2] - q[2]);
      const base = Math.max(0.7, S / 100);
      ctx.fillStyle = color ?? palette.current.accent;
      for (const q of pr) {
        const d = (q[2] + 1) / 2;
        ctx.globalAlpha = 0.1 + 0.9 * d;
        ctx.beginPath();
        ctx.arc(q[0], q[1], base * (0.5 + d * 0.95), 0, TAU);
        ctx.fill();
      }
      // Núcleo central.
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(S / 2, S / 2, base * 1.7 * (1 + burst * 0.8), 0, TAU);
      ctx.fill();
    };

    redrawRef.current();
  });

  return (
    <canvas
      ref={canvasRef}
      width={size}
      height={size}
      aria-hidden="true"
      className={className}
      style={{ width: size, height: size, flex: `0 0 ${size}px`, ...style }}
    />
  );
}
