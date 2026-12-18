/**
 * CloudStage: continuous multi-plane sunrise cloud backdrop with real RGBA alpha cutouts.
 *
 * - mode="scroll" (Home Cover): drives all four planes from scroll progress (--sc-p, --sc-deep)
 *   plus subtle pointer micro-depth (--px, --py).
 * - mode="room" (Studio, Speak, Profile): holds the serene parted-clouds framing (--sc-p: 1,
 *   --sc-deep: 0.28) with subtle pointer depth so floating glass widgets stay calm and steady.
 */

import { useEffect, useRef, useState, type ReactNode } from 'react';

const PLATES = [
  '/clouds/sky-plate.jpg',
  '/clouds/clouds-mid.png',
  '/clouds/clouds-fore-left.png',
  '/clouds/clouds-fore-right.png',
] as const;

let preloaded = false;

function preloadAll(urls: readonly string[]): Promise<void> {
  if (preloaded) return Promise.resolve();
  return Promise.all(
    urls.map(
      (src) =>
        new Promise<void>((resolve) => {
          const img = new Image();
          img.onload = () => resolve();
          img.onerror = () => resolve();
          img.src = src;
        }),
    ),
  ).then(() => {
    preloaded = true;
  });
}

interface Props {
  mode?: 'scroll' | 'room';
  children: ReactNode;
}

export function CloudStage({ mode = 'scroll', children }: Props) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(preloaded);

  useEffect(() => {
    if (ready) return;
    let mounted = true;
    void preloadAll(PLATES).then(() => {
      if (mounted) setReady(true);
    });
    return () => {
      mounted = false;
    };
  }, [ready]);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    if (mq?.matches) {
      root.style.setProperty('--sc-p', mode === 'room' ? '1' : '0');
      root.style.setProperty('--sc-deep', mode === 'room' ? '0.28' : '0');
      root.style.setProperty('--px', '0');
      root.style.setProperty('--py', '0');
      return;
    }

    let raf = 0;
    let curP = mode === 'room' ? 1 : 0;
    let curDeep = mode === 'room' ? 0.28 : 0;
    let curPx = 0;
    let curPy = 0;
    let targetPx = 0;
    let targetPy = 0;

    const readScroll = () => {
      if (mode === 'room') return { p: 1, deep: 0.28 };
      const vh = Math.max(window.innerHeight, 1);
      const y = window.scrollY;
      const heroSpan = Math.max(vh * 0.85, 320);
      const p = Math.max(0, Math.min(1, y / heroSpan));
      const maxScroll = Math.max(document.documentElement.scrollHeight - vh, 1);
      const deep = maxScroll > heroSpan ? Math.max(0, Math.min(1, (y - heroSpan) / Math.max(maxScroll - heroSpan, 1))) : 0;
      return { p, deep };
    };

    const tick = () => {
      raf = 0;
      const { p, deep } = readScroll();
      if (mode === 'scroll' && p === 0 && window.scrollY === 0 && curP > 0.25) {
        curP = 0;
        curDeep = 0;
      } else {
        curP += (p - curP) * 0.18;
        curDeep += (deep - curDeep) * 0.16;
      }
      curPx += (targetPx - curPx) * 0.08;
      curPy += (targetPy - curPy) * 0.08;

      if (Math.abs(p - curP) < 0.0005) curP = p;
      if (Math.abs(deep - curDeep) < 0.0005) curDeep = deep;
      if (Math.abs(targetPx - curPx) < 0.0005) curPx = targetPx;
      if (Math.abs(targetPy - curPy) < 0.0005) curPy = targetPy;

      root.style.setProperty('--sc-p', curP.toFixed(4));
      root.style.setProperty('--sc-deep', curDeep.toFixed(4));
      root.style.setProperty('--px', curPx.toFixed(4));
      root.style.setProperty('--py', curPy.toFixed(4));

      const settling =
        Math.abs(p - curP) >= 0.0005 ||
        Math.abs(deep - curDeep) >= 0.0005 ||
        Math.abs(targetPx - curPx) >= 0.0005 ||
        Math.abs(targetPy - curPy) >= 0.0005;
      if (settling) raf = window.requestAnimationFrame(tick);
    };

    const wake = () => {
      if (!raf) raf = window.requestAnimationFrame(tick);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      targetPx = (e.clientX / Math.max(window.innerWidth, 1) - 0.5) * 2;
      targetPy = (e.clientY / Math.max(window.innerHeight, 1) - 0.5) * 2;
      wake();
    };

    const onPointerLeave = () => {
      targetPx = 0;
      targetPy = 0;
      wake();
    };

    const initial = readScroll();
    curP = initial.p;
    curDeep = initial.deep;
    root.style.setProperty('--sc-p', curP.toFixed(4));
    root.style.setProperty('--sc-deep', curDeep.toFixed(4));
    root.style.setProperty('--px', '0');
    root.style.setProperty('--py', '0');

    if (mode === 'scroll') {
      window.addEventListener('scroll', wake, { passive: true });
      window.addEventListener('resize', wake, { passive: true });
    }
    window.addEventListener('pointermove', onPointerMove, { passive: true });
    document.addEventListener('pointerleave', onPointerLeave, { passive: true });

    return () => {
      if (raf) window.cancelAnimationFrame(raf);
      window.removeEventListener('scroll', wake);
      window.removeEventListener('resize', wake);
      window.removeEventListener('pointermove', onPointerMove);
      document.removeEventListener('pointerleave', onPointerLeave);
    };
  }, [mode]);

  return (
    <div ref={rootRef} className={`cl-stage cl-stage--${mode}`} data-ready={ready ? 'true' : 'false'}>
      {/* Rear planes: Sky + Sun (Plane 0) and Midground Cloud Sea (Plane 1) */}
      <div className="cl-backdrop" aria-hidden="true">
        <img className="cl-plane cl-plane--sky" src="/clouds/sky-plate.jpg" alt="" width={1344} height={756} />
        <img className="cl-plane cl-plane--mid" src="/clouds/clouds-mid.png" alt="" width={1344} height={756} />
        <div className="cl-horizon-glow" />
      </div>

      {/* Foreground parting cloud wings (Plane 3) */}
      <div className="cl-fore-wrap" aria-hidden="true">
        <img className="cl-plane cl-plane--fore-left" src="/clouds/clouds-fore-left.png" alt="" width={1344} height={756} />
        <img className="cl-plane cl-plane--fore-right" src="/clouds/clouds-fore-right.png" alt="" width={1344} height={756} />
      </div>

      {children}
    </div>
  );
}
