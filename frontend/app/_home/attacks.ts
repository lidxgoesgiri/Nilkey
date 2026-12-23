import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { asExpected, stateOf } from '@/lib/answer';
import { type Answer, type AttackRun, ask, type Problem } from '@/lib/api';
import { calm, useRetry, whenSeen } from '@/lib/hooks';

/** The recorded release has a place in the row too. Nobody has to ask for its answer. */
export const RELEASE = 'recorded';

/** What lies in the big place. While one comes and one goes there are two. */
export type Card = {
  /** Counts up. 0 is the release that the page starts with. */
  key: number;
  id: string;
  look: '' | 'is-asking' | 'is-judging';
  /** Milliseconds from one hole to the next. */
  gap: number;
  run?: AttackRun;
  problem?: Problem;
};
/** `reused`: the server had the last answer already. */
type Tally = { refused: number; last?: AttackRun; reused?: boolean };
type Reply = Promise<Partial<Answer<AttackRun>>>;

/** The opening and the run after it play once in a visit. This survives a change of page, the storage a reload. */
let opened = false;
const KEY = 'nilkey-opened';
const played = () => {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
};
/** For the HTML of the server: after a reload it takes the opening away before anything is painted. */
export const SKIP = `try{sessionStorage.getItem('${KEY}')&&document.currentScript.parentElement.classList.remove('is-opening')}catch{}`;

/** The answers stay for a visitor who comes back from another page. */
const kept: Record<string, AttackRun> = {};

/** In milliseconds. The first attack is slow enough to follow, then they get faster. */
const PACE = [
  { gap: 40, flight: 380, rest: 600 },
  { gap: 28, flight: 300, rest: 350 },
  { gap: 16, flight: 260, rest: 100 },
] as const;

const send = async (id?: string): Reply =>
  id && id !== RELEASE ? ask<AttackRun>(`/attacks/${id}/runs`, { method: 'POST' }) : {};

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Until everything in it stands still. */
const settled = (el: Element) =>
  Promise.allSettled(el.getAnimations({ subtree: true }).map((one) => one.finished));

/** Until half of it is on screen, or it fills half of a low window. In a hidden tab nothing is. */
const seen = (el: Element) =>
  new Promise<void>((then) => {
    whenSeen(el, then, { threshold: Math.min(0.5, innerHeight / 2 / el.clientHeight) });
  });

/** A-34: a ticket on its way between its place in the row and the big place. */
function fly(ticket: Element, slot: Element, duration: number, home?: boolean) {
  const big = (ticket.parentElement as Element).getBoundingClientRect();
  const { x, y, width } = slot.getBoundingClientRect();
  const small = `translate(${x - big.x}px, ${y - big.y}px) scale(${width / big.width})`;
  const way = home
    ? [
        { transform: getComputedStyle(ticket).transform, opacity: 1 },
        { opacity: 1, offset: 0.6 },
        { transform: small, opacity: 0 },
      ]
    : [{ transform: small }, { transform: 'none' }];
  const easing = 'cubic-bezier(0.2, 0.7, 0.1, 1)';
  return ticket.animate(way, { duration, easing, fill: home ? 'forwards' : 'none' }).finished;
}

/** Sends attacks to testnet and moves their tickets. `hero` contains the big place and the row. */
export function useAttacks(list: { id: string }[], hero: RefObject<HTMLElement | null>) {
  // A click on the logo renders the page again with a new copy of the list. That must not end the run.
  const [attacks] = useState(list);
  const [opening, setOpening] = useState(!opened);
  const [cards, setCards] = useState<Card[]>([{ key: 0, id: RELEASE, look: '', gap: 0 }]);
  const [runs, setRuns] = useState(kept);
  /** Only while all of them run. */
  const [tally, setTally] = useState<Tally>();
  const shown = useRef({ key: 0, id: RELEASE });
  /** Its identity tells one run of all attacks from the next one. */
  const sweep = useRef<object>(undefined);

  /** Resolves when the answer is on the ticket. Without one, or when another ticket came, to nothing. */
  const play = useCallback(
    async (
      id: string,
      reply = send(id),
      { gap, flight }: { gap: number; flight: number } = PACE[0],
    ) => {
      const stage = hero.current?.querySelector('.show');
      if (!stage) return;
      const old = shown.current;
      const key = old.key + 1;
      const flies = old.id !== id && !calm();
      shown.current = { key, id };
      flushSync(() => {
        setOpening(false);
        setCards((all) => [
          ...(flies ? all : all.slice(0, -1)),
          { key, id, gap, look: 'is-asking' },
        ]);
      });
      const ticket = stage.lastElementChild as Element;
      const slot = (one: string) =>
        hero.current?.querySelector(`[data-id="${one}"] .slot`) as Element;
      if (flies)
        fly(ticket.previousElementSibling as Element, slot(old.id), flight * 0.8, true).then(() =>
          setCards((all) => all.filter((one) => one.key !== old.key)),
        );
      const [{ data: run, problem }] = await Promise.all([
        reply,
        flies && fly(ticket, slot(id), flight),
      ]);
      if (run) {
        kept[id] = run;
        setRuns({ ...kept });
      }
      if (shown.current.key !== key) return;
      // Without the number of a check there is nothing to count
      const look = stateOf(run) ? 'is-judging' : '';
      flushSync(() =>
        setCards((all) =>
          all.map((one) => (one.key === key ? { ...one, look, run, problem } : one)),
        ),
      );
      await settled(ticket);
      return shown.current.key === key ? run : undefined;
    },
    [hero],
  );

  const stop = useCallback(() => {
    sweep.current = undefined;
    setTally(undefined);
  }, []);

  /** One attack after the other, then the release. `first` is the answer to a run that nobody asked for. */
  const runAll = useCallback(
    async (first?: Reply) => {
      const mine = {};
      const goesOn = () => sweep.current === mine;
      sweep.current = mine;
      setTally({ refused: 0 });
      let next = first ?? send(attacks[0]?.id);
      for (const [i, { id }] of attacks.entries()) {
        const stage = hero.current?.querySelector('.show');
        if (stage) await seen(stage);
        const reply = next;
        // So it ends without a message
        if (first && (await reply).problem) break;
        if (!goesOn()) return;
        // The next request goes out when this answer is there, never two at once
        next = reply.then(({ data }) =>
          send(asExpected(data) && goesOn() ? attacks[i + 1]?.id : undefined),
        );
        const before = kept[id]?.ran_at;
        const pace = PACE[Math.min(i, 2) as 0 | 1 | 2];
        const run = await play(id, reply, pace);
        if (!goesOn()) return;
        if (!asExpected(run)) return stop(); // What went wrong stays on the ticket
        setTally({ refused: i + 1, last: run, reused: run?.ran_at === before });
        await pause(calm() ? 600 : pace.rest);
      }
      if (!goesOn()) return;
      stop();
      play(RELEASE);
    },
    [attacks, hero, play, stop],
  );

  useLayoutEffect(() => {
    let here = true;
    const start = async (section: Element) => {
      // The first question wakes the server while the opening plays
      const first = send(attacks[0]?.id);
      await settled(section);
      if (!here) return;
      setOpening(false);
      opened = true;
      try {
        sessionStorage.setItem(KEY, '1');
      } catch {} // Without storage all of it plays again after a reload
      await pause(450);
      if ((await first).problem) return;
      await seen(section.querySelector('.show') as Element);
      // A visitor who pressed something has taken over
      if (here && !calm() && !shown.current.key && !sweep.current) runAll(first);
    };
    if (opened || calm() || played()) setOpening(false);
    else if (hero.current) start(hero.current);
    return () => {
      here = false;
      sweep.current = undefined;
    };
  }, [attacks, hero, runAll]);

  const { id, problem } = cards.at(-1) as Card;
  // After the countdown, or when the connection is back, the same attack goes out again
  useRetry(
    problem,
    useCallback(() => play(id), [play, id]),
  );

  return { cards, runs, tally, opening, play, runAll, stop };
}
