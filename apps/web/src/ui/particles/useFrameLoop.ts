import { useEffect, useRef, type RefObject } from 'react'
import type { DrawFn } from './common'

export function useFrameLoop(drawRef: RefObject<DrawFn>, stillTs: number, canvasRef: RefObject<HTMLCanvasElement | null>): RefObject<() => void> {
  const redrawRef = useRef<() => void>(() => {});
  useEffect(() => {
    const mq =
      typeof window.matchMedia === 'function'
        ? window.matchMedia('(prefers-reduced-motion: reduce)')
        : null;
    let raf = 0;
    let inView = typeof IntersectionObserver === 'undefined';
    const safeDraw = (ts: number, still: boolean) => {
      try {
        drawRef.current(ts, still);
      } catch {
        /* la fuente también silencia los errores de dibujo (zStart) */
      }
    };
    const stop = () => {
      if (raf) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
    };
    const loop = (ts: number) => {
      safeDraw(ts, false);
      raf = requestAnimationFrame(loop);
    };
    const sync = () => {
      stop();
      if (document.hidden || !inView) return;
      if (mq?.matches) safeDraw(stillTs, true);
      else raf = requestAnimationFrame(loop);
    };
    redrawRef.current = () => {
      if (mq?.matches && !document.hidden && inView) safeDraw(stillTs, true);
    };
    const observer = typeof IntersectionObserver !== 'undefined' ? new IntersectionObserver(entries => {
      inView = entries.some(entry => entry.isIntersecting);
      sync();
    }) : undefined;
    if (canvasRef.current) observer?.observe(canvasRef.current);
    sync();
    document.addEventListener('visibilitychange', sync);
    mq?.addEventListener('change', sync);
    const onResize = () => redrawRef.current();
    window.addEventListener('resize', onResize);
    return () => {
      stop();
      observer?.disconnect();
      redrawRef.current = () => {};
      document.removeEventListener('visibilitychange', sync);
      mq?.removeEventListener('change', sync);
      window.removeEventListener('resize', onResize);
    };
  }, [drawRef, stillTs, canvasRef]);
  return redrawRef;
}
