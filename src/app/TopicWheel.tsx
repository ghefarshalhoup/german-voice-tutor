/**
 * A vertical wheel that sits inside the sentence „Ich möchte heute [ … ] üben?".
 * The selected topic is in the middle; its neighbours show above and below (it wraps).
 *
 * Works with: arrow up/down (and Home/End), the mouse wheel, drag or swipe, and a click on a
 * neighbour. Semantics: role="listbox" with aria-activedescendant, so a screen reader hears
 * the selected option while focus stays on the wheel.
 */

import { useEffect, useId, useRef, type KeyboardEvent, type PointerEvent } from 'react';

interface Option<T extends string> {
  id: T;
  label: string;
}

interface Props<T extends string> {
  options: ReadonlyArray<Option<T>>;
  value: T;
  onChange: (value: T) => void;
  label: string;
}

const ROW = 44; // px between rows
const DRAG_STEP = 28; // px of drag per step
const WHEEL_COOLDOWN_MS = 180;

export function TopicWheel<T extends string>({ options, value, onChange, label }: Props<T>) {
  const baseId = useId();
  const ref = useRef<HTMLDivElement>(null);
  const index = Math.max(0, options.findIndex((o) => o.id === value));
  const count = options.length;
  const drag = useRef<{ startY: number; steps: number; moved: boolean } | null>(null);
  const lastWheel = useRef(0);

  const select = (next: number) => onChange(options[((next % count) + count) % count].id);
  const step = (delta: number) => select(index + delta);

  // React's onWheel is passive, so preventDefault (keep the page from scrolling) needs a
  // native listener.
  const stepRef = useRef(step);
  stepRef.current = step;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const now = performance.now();
      if (Math.abs(event.deltaY) < 4 || now - lastWheel.current < WHEEL_COOLDOWN_MS) return;
      lastWheel.current = now;
      stepRef.current(event.deltaY > 0 ? 1 : -1);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys: Record<string, () => void> = {
      ArrowDown: () => step(1),
      ArrowUp: () => step(-1),
      Home: () => select(0),
      End: () => select(count - 1),
    };
    const action = keys[event.key];
    if (action) {
      event.preventDefault();
      action();
    }
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    drag.current = { startY: event.clientY, steps: 0, moved: false };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    // Capture only once it is really a drag, so a plain click still reaches the option.
    if (!d.moved && Math.abs(d.startY - event.clientY) > 6) {
      d.moved = true;
      event.currentTarget.setPointerCapture(event.pointerId);
    }
    // Dragging up brings the next item into the middle, like a real drum.
    const steps = Math.trunc((d.startY - event.clientY) / DRAG_STEP);
    if (steps !== d.steps) {
      step(steps - d.steps);
      d.steps = steps;
      d.moved = true;
    }
  };
  const onPointerUp = () => {
    // Keep `moved` until the click handler runs, then clear.
    window.setTimeout(() => (drag.current = null), 0);
  };

  /** Position of an option relative to the selected one: -1 above, 0 middle, +1 below. */
  const offsetOf = (i: number) => {
    let off = i - index;
    if (off > count / 2) off -= count;
    if (off < -count / 2) off += count;
    return off;
  };

  return (
    <div
      ref={ref}
      className="er-wheel"
      role="listbox"
      tabIndex={0}
      aria-label={label}
      aria-activedescendant={`${baseId}-${value}`}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
    >
      {options.map((option, i) => {
        const off = offsetOf(i);
        const selected = off === 0;
        return (
          <div
            key={option.id}
            id={`${baseId}-${option.id}`}
            role="option"
            aria-selected={selected}
            className="er-wheel__item"
            style={{
              transform: `translateY(${off * ROW}px) scale(${selected ? 1 : 0.88})`,
              opacity: Math.abs(off) > 1 ? 0 : selected ? 1 : 0.7,
            }}
            onClick={() => {
              if (drag.current?.moved) return;
              select(i);
              ref.current?.focus();
            }}
          >
            {option.label}
          </div>
        );
      })}
    </div>
  );
}
