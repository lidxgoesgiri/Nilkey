'use client';

import { useEffect, useRef, useState } from 'react';
import { Button, ButtonLink } from '@/components/parts';
import { FIRST, Releases } from '@/components/releases';
import { Trouble } from '@/components/trouble';
import { ask, type Problem, type Release, type ReleaseList } from '@/lib/api';
import { useRead, useRetry } from '@/lib/hooks';

type Props = { account: string; recorded: Release; earlier: string };
/** What `Load more` added. */
type Rest = { items: Release[]; next?: string | null; busy?: boolean; problem?: Problem };

export function ReleasePages({ account, recorded, earlier }: Props) {
  const path = `/releases?account=${account}&limit=${FIRST}`;
  const first = useRead<ReleaseList>(path);
  const [rest, set] = useState<Rest>({ items: [] });
  const next = rest.next === undefined ? first.data?.next_cursor : rest.next;
  const box = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  /** Where the focus goes next: to this row, or to the button when there is no such row. */
  const row = useRef<number>(null);
  /** The focus follows only somebody who pressed the button. */
  const follow = (to: number) => {
    if (end.current?.contains(document.activeElement)) row.current = to;
  };

  const more = async () => {
    if (rest.busy || !first.data || !next) return;
    follow(-1);
    set({ ...rest, busy: true, problem: undefined });
    const { data, problem } = await ask<ReleaseList>(`${path}&cursor=${encodeURIComponent(next)}`);
    follow(first.data.items.length + rest.items.length);
    set(
      data
        ? { items: [...rest.items, ...data.items], next: data.next_cursor }
        : { ...rest, busy: false, problem },
    );
  };
  useEffect(() => {
    if (row.current === null) return;
    const rows = box.current?.querySelectorAll<HTMLElement>('a.nk-rel');
    (rows?.[row.current] ?? end.current?.querySelector('button'))?.focus();
    row.current = null;
  });
  useRetry(rest.problem, more);

  const data = first.data && { ...first.data, items: [...first.data.items, ...rest.items] };
  return (
    <div ref={box}>
      <Releases
        {...first}
        data={data}
        again={() => {
          set({ items: [] });
          first.again();
        }}
        recorded={recorded}
        earlier={earlier}
        rows={5}
        action={<ButtonLink href="/releases/recorded">See the recorded release</ButtonLink>}
      />
      <div ref={end} className="nk-end">
        {rest.problem ? (
          <Trouble
            problem={rest.problem}
            action={
              <Button className="nk-btn-s" onClick={more}>
                Try again
              </Button>
            }
          />
        ) : (
          next && (
            <Button
              className="nk-btn2"
              aria-disabled={!!rest.busy}
              aria-busy={!!rest.busy}
              onClick={more}
            >
              {rest.busy ? 'Loading…' : 'Load more'}
            </Button>
          )
        )}
      </div>
    </div>
  );
}
