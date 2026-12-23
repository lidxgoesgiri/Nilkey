'use client';

import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { InlineScript } from '@/components/inline-script';
import { Button, ExternalLink, Tag } from '@/components/parts';
import { type Row, Ticket } from '@/components/ticket';
import { calm } from '@/lib/hooks';
import { vars } from '@/lib/vars';

/** In one visit the opening plays once. This survives a change of page, the storage a reload. */
let opened = false;
const KEY = 'nilkey-opened';
const played = () => {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
};
const SKIP = `try{sessionStorage.getItem('${KEY}')&&document.currentScript.previousElementSibling.classList.replace('is-waiting','is-done')}catch{}`;

const CLASSES = {
  /** From the server: the script has not started yet. */
  waiting: 'is-waiting',
  /** The ticket is not on screen yet. */
  ready: 'is-ready',
  opening: 'is-drawing is-playing',
  again: 'is-playing',
  done: 'is-done',
};

type Props = { tag: string; rows: Row[]; contract: ReactNode; state: ReactNode; url: string };

export function Panel({ tag, rows, contract, state, url }: Props) {
  const [{ stage, turn }, set] = useState(() => ({
    stage: (opened ? 'done' : 'waiting') as keyof typeof CLASSES,
    turn: 0,
  }));
  const panel = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const ticket = panel.current?.querySelector('.nk-ticket');
    if (!ticket || opened) return;
    const go = (to: keyof typeof CLASSES) => set((was) => ({ ...was, stage: to }));
    // It played before a reload, or this script came so late that the ticket is there
    if (calm() || played() || getComputedStyle(ticket).opacity === '1') {
      opened = true;
      return go('done');
    }
    go('ready');
    const watch = new IntersectionObserver(
      ([entry]) => {
        if (!entry?.isIntersecting) return;
        watch.disconnect();
        opened = true;
        try {
          sessionStorage.setItem(KEY, '1');
        } catch {} // Without storage the opening plays again after a reload
        go('opening');
      },
      // Half of the ticket, or half of a window that is lower than the ticket: a laptop at 400% zoom
      { threshold: Math.min(0.5, innerHeight / 2 / ticket.clientHeight) },
    );
    watch.observe(ticket);
    return () => watch.disconnect();
  }, []);

  return (
    <>
      <div
        ref={panel}
        className={`panel ${CLASSES[stage]}`}
        style={vars({ '--t0': stage === 'opening' ? '1000ms' : '0ms' })}
        suppressHydrationWarning
      >
        <div>
          <Tag>{tag}</Tag>
        </div>
        {/* A new key starts the motion again */}
        <Ticket key={`ticket${turn}`} rows={rows} state={21} className="is-auto" edge />
        <div className="line nk-small">
          {contract}
          <span key={`state${turn}`} className="state">
            {state}
          </span>
        </div>
        <div className="line">
          <Button
            className="nk-btn2 nk-btn-s replay"
            onClick={() => set((was) => ({ stage: 'again', turn: was.turn + 1 }))}
          >
            Replay
          </Button>
          <ExternalLink href={url}>Open in explorer</ExternalLink>
        </div>
      </div>
      <InlineScript>{SKIP}</InlineScript>
    </>
  );
}
