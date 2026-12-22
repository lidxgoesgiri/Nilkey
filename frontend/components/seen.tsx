'use client';

import { useEffect, useRef, useState } from 'react';
import { type Row, Ticket } from './ticket';

/**
 * For a motion that plays once, when the part that matters is on screen. Three classes:
 * is-unseen in the HTML of the server, is-awake when the script runs, is-seen when it plays.
 */
export function useSeen<T extends Element>(part: string) {
  const ref = useRef<T>(null);
  const [seen, set] = useState<'is-unseen' | 'is-awake' | 'is-seen'>('is-unseen');
  useEffect(() => {
    const target = ref.current?.querySelector(part);
    if (!target) return;
    set('is-awake');
    const watch = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      watch.disconnect();
      set('is-seen');
    });
    watch.observe(target);
    return () => watch.disconnect();
  }, [part]);
  return { ref, seen };
}

/** The ticket of a release. Its 21 holes are punched when the last one is on screen. */
export function PassedTicket({ rows }: { rows: Row[] }) {
  const { ref, seen } = useSeen<HTMLDivElement>('.nk-hole:last-child');
  return <Ticket ref={ref} rows={rows} state={21} className={`is-auto ${seen}`} />;
}
