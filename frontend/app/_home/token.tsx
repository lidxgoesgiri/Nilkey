'use client';

import { useEffect, useRef } from 'react';

/**
 * The raw token over the table of its claims. The scene in home-motion.css needs numbers that only
 * the browser knows: how much of the token fits, where each line and row is, and how far each of
 * the four values has to travel to its place on the ticket.
 */
export function RawToken({ token }: { token: string }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const raw = ref.current;
    const box = raw?.parentElement;
    const scene = raw?.closest<HTMLElement>('.split');
    if (!raw || !box || !scene) return;

    const lineOf = (text: string) => {
      const line = document.createElement('span');
      line.textContent = text;
      return line;
    };
    const measure = () => {
      const rows = [...scene.querySelectorAll('tr')];
      for (const row of rows) row.classList.remove('is-out');
      if (getComputedStyle(raw).display === 'none') return;

      // As much of the token as fits
      const area = box.getBoundingClientRect();
      const probe = document.createElement('bdi');
      probe.textContent = '0';
      raw.replaceChildren(lineOf(''));
      raw.firstChild?.appendChild(probe);
      const width = Math.floor(area.width / probe.getBoundingClientRect().width);
      const height = raw.firstElementChild?.getBoundingClientRect().height ?? 0;
      const count = Math.min(12, Math.floor(area.height / height));
      raw.replaceChildren(
        ...Array.from({ length: count }, (_, i) =>
          i < count - 1
            ? lineOf(token.slice(i * width, (i + 1) * width))
            : lineOf(`${token.slice(i * width, (i + 1) * width - 1)}…`),
        ),
      );

      // Where the reading line meets each line of the token and each row, from 0 to 1
      const at = (el: HTMLElement, y: number) =>
        el.style.setProperty('--y', ((y - area.top) / area.height).toFixed(3));
      for (const line of raw.querySelectorAll('span')) at(line, line.getBoundingClientRect().top);
      rows.forEach((row, i) => {
        const { bottom } = row.getBoundingClientRect();
        at(row, bottom);
        row.classList.toggle('is-out', i > 3 && bottom > area.bottom + 0.5);
      });

      // From the claim to the ticket
      const from = [...scene.querySelectorAll('.part')];
      scene.querySelectorAll<HTMLElement>('.nk-ticket dd').forEach((to, i) => {
        const a = from[i]?.getBoundingClientRect();
        const b = to.getBoundingClientRect();
        if (!a) return;
        to.style.setProperty('--dx', `${a.left - b.left}px`);
        to.style.setProperty('--dy', `${a.top + a.height / 2 - b.top - b.height / 2 + 1}px`);
      });
    };
    const watch = new ResizeObserver(measure);
    watch.observe(scene);
    document.fonts.ready.then(measure);
    return () => watch.disconnect();
  }, [token]);
  return <p ref={ref} className="raw nk-data" aria-hidden="true" translate="no" />;
}
