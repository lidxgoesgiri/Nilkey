'use client';

import { useEffect } from 'react';

const onScreen = (el: Element) => {
  const { top, bottom } = el.getBoundingClientRect();
  return bottom > 0 && top < innerHeight && el.checkVisibility({ opacityProperty: true });
};

/** A page has one ticket that goes along: the one in the row that was clicked, else the first in view. */
export function TicketGoesAlong() {
  useEffect(() => {
    const choose = (e: MouseEvent) => {
      const link = e.target instanceof Element && e.target.closest('a');
      if (!link) return;
      const all = [...document.querySelectorAll<HTMLElement>('main .nk-ticket')];
      const one = link.querySelector('main .nk-ticket') ?? all.find(onScreen);
      for (const ticket of all)
        ticket.style.viewTransitionName = ticket === one ? 'nk-ticket' : 'none';
    };
    document.addEventListener('click', choose, true);
    return () => document.removeEventListener('click', choose, true);
  }, []);
  return null;
}
