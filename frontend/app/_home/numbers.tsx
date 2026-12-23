'use client';

import { type ReactNode, useEffect, useRef } from 'react';
import { calm, whenSeen } from '@/lib/hooks';
import { vars } from '@/lib/vars';

type Props = {
  value: number;
  unit?: string;
  /** What the number counts, drawn. */
  mark: ReactNode;
  /** The motion takes as long as the value says, in seconds. */
  real?: boolean;
  children: ReactNode;
};

/** The server sends the final number. It counts up once, when it comes into view. */
export function CountUp({ value, unit, mark, real, children }: Props) {
  const item = useRef<HTMLLIElement>(null);
  const number = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const li = item.current;
    const text = number.current;
    if (!li || !text || calm()) return;
    const show = (n: number) => {
      text.textContent = String(n);
    };
    const arm = () => {
      if (li.className) return;
      li.className = 'is-armed';
      show(0);
    };
    let frame = 0;
    const start = () => {
      arm();
      li.className = 'is-counting';
      const begin = performance.now();
      const step = (now: number) => {
        const done = Math.min(1, Math.max(0, now - begin) / (real ? value * 1000 : 900));
        show(Math.floor(value * (real ? done : 1 - (1 - done) ** 3)));
        if (done < 1) frame = requestAnimationFrame(step);
      };
      frame = requestAnimationFrame(step);
    };
    // It goes to zero shortly before anyone sees it
    const stops = [
      whenSeen(li, arm, { rootMargin: '0px 0px 15% 0px' }),
      whenSeen(li, start, { threshold: 0.7 }),
    ];
    return () => {
      for (const stop of stops) stop();
      cancelAnimationFrame(frame);
      show(value);
      li.className = '';
    };
  }, [value, real]);
  return (
    <li ref={item}>
      <p className="nk-number">
        <span className="nk-sr">{value}</span>
        <span
          ref={number}
          className="n"
          aria-hidden="true"
          style={vars({ '--len': `${value}`.length })}
        >
          {value}
        </span>
        {unit && <small>{unit}</small>}
      </p>
      <div className="mark" aria-hidden="true">
        {mark}
      </div>
      <p>{children}</p>
    </li>
  );
}
