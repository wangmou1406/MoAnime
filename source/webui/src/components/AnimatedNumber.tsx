import { useEffect, useRef, useState } from 'react';
import { getServerState } from '../mo/serverState';

function reducedMotionActive(): boolean {
  if (typeof document === 'undefined') return false;
  if (document.documentElement.dataset.motion === 'reduced') return true;
  if (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return true;
  try {
    const stored = getServerState()['ui.personalization'] as { reduceMotion?: boolean } | undefined;
    return stored?.reduceMotion === true;
  } catch {
    return false;
  }
}

const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);

export function AnimatedNumber({ value, className, duration = 700 }: { value: number; className?: string; duration?: number }) {
  const [display, setDisplay] = useState(() => (reducedMotionActive() ? value : 0));
  const fromRef = useRef(reducedMotionActive() ? value : 0);
  const frameRef = useRef<number | null>(null);

  useEffect(() => {
    if (reducedMotionActive()) {
      fromRef.current = value;
      setDisplay(value);
      return;
    }
    const from = fromRef.current;
    if (from === value) return;
    let startedAt: number | null = null;
    const step = (now: number) => {
      if (document.documentElement.dataset.motion === 'reduced' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        fromRef.current = value;
        setDisplay(value);
        frameRef.current = null;
        return;
      }
      if (startedAt === null) startedAt = now;
      const progress = Math.min(1, (now - startedAt) / duration);
      const next = Math.round(from + (value - from) * easeOutCubic(progress));
      fromRef.current = next;
      setDisplay(next);
      if (progress < 1) {
        frameRef.current = window.requestAnimationFrame(step);
      } else {
        fromRef.current = value;
        setDisplay(value);
        frameRef.current = null;
      }
    };
    frameRef.current = window.requestAnimationFrame(step);
    return () => {
      if (frameRef.current !== null) window.cancelAnimationFrame(frameRef.current);
    };
  }, [value, duration]);

  return <span className={className}>{display}</span>;
}
