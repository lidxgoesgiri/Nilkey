'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, ViewTransition } from 'react';
import { PAGES } from '@/lib/site';
import { Icon } from './icon';
import { Tag } from './parts';
import { Ticket } from './ticket';

/** On the home page the router stays where it is, so the logo takes the visitor to the top. */
export const Logo = () => (
  <Link
    className="nk-logo"
    href="/"
    onNavigate={() => {
      if (location.pathname === '/') scrollTo(0, 0);
    }}
  >
    <Ticket state={21} className="is-mini" hidden />
    Nilkey
  </Link>
);

export function Bar({ here, field: own }: { here?: string; field: string }) {
  const [field, setField] = useState(own);
  const menu = useRef<HTMLDialogElement>(null);

  // A page with fields of its own: the bar takes the colour of the part that touches the top.
  useEffect(() => {
    if (!document.querySelector('[data-bar]')) return;
    const watch = new IntersectionObserver(
      (parts) => {
        // Where two parts meet, the lower one counts
        const top = parts.findLast((part) => part.isIntersecting)?.target;
        if (top instanceof HTMLElement) setField(top.dataset.bar ?? 'white');
      },
      { rootMargin: '0px 0px -99% 0px' },
    );
    for (const part of document.querySelectorAll('main > section, footer')) watch.observe(part);
    return () => watch.disconnect();
  }, []);

  const links = (icon?: boolean) =>
    PAGES.map(([name, href]) => (
      <Link key={href} href={href} aria-current={name === here ? 'page' : undefined}>
        {name}
        {icon && <Icon name="arrow-right" />}
      </Link>
    ));

  return (
    <>
      <ViewTransition name="nk-bar" share="auto" default="none">
        <header className={`nk-bar nk-f-${field}`}>
          <div className="nk-wrap is-wide">
            <Logo />
            <Tag>Testnet</Tag>
            <nav className="nk-nav" aria-label="Main">
              {links()}
            </nav>
            <button
              type="button"
              className="nk-menu-btn"
              aria-haspopup="dialog"
              onClick={() => menu.current?.showModal()}
            >
              Menu
            </button>
          </div>
        </header>
      </ViewTransition>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: Esc closes a dialog by itself */}
      <dialog
        ref={menu}
        className="nk-menu nk-f-white"
        aria-label="Menu"
        onClick={(e) => {
          // Only a link to another page leaves it open: the next page comes without the menu.
          const link = e.target instanceof Element && e.target.closest('ul a:not([aria-current])');
          if (!link) menu.current?.close();
        }}
      >
        <div className="nk-wrap is-wide">
          <Logo />
          <Tag>Testnet</Tag>
          <button type="button" className="nk-menu-btn">
            Close
          </button>
        </div>
        <ul className="nk-wrap is-wide">
          {links(true).map((link) => (
            <li key={link.key}>{link}</li>
          ))}
        </ul>
      </dialog>
    </>
  );
}
