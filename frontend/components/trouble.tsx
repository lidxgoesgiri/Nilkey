'use client';

import { type ReactNode, useEffect, useState } from 'react';
import type { Problem } from '@/lib/api';
import { Button, Notice } from './parts';

const AGAIN = 'Try again in a moment.';

/** What happened, then what to do, by the problem type of the API. `ask` adds the last two. */
const TEXTS: Record<string, [cause: string, next: string]> = {
  'invalid-request': ['Some fields are not right.', 'Check the marked fields.'],
  'payload-too-large': ['This is too long.', 'Shorten the values and try again.'],
  'unsupported-media-type': [
    'This page sent something that the server cannot read.',
    'Reload the page and try again.',
  ],
  'repository-unavailable': [
    'GitHub does not show this repository to everyone.',
    'Check the name, or make the repository public. A private repository needs your own server.',
  ],
  'target-unsupported': [
    'Nilkey cannot release this contract.',
    'Check the address, or give the contract an upgrade function.',
  ],
  'rate-limited': ['Too many requests from your network.', AGAIN],
  internal: ['Something went wrong on our server.', AGAIN],
  'upstream-failed': ['The Stellar node or GitHub did not answer.', AGAIN],
  'upstream-timeout': ['Testnet or GitHub took too long to answer.', AGAIN],
  'no-answer': ['Our server did not answer.', AGAIN],
  offline: ['You are offline.', 'This page continues when the connection is back.'],
};
export const textOf = (kind: string) => TEXTS[kind] ?? (TEXTS.internal as [string, string]);

const secondsTo = (until: number) => Math.max(1, Math.ceil((until - Date.now()) / 1000));

/** Counts down in place, so a screen reader does not read the whole message again. */
function Countdown({ until }: { until: number }) {
  const [left, set] = useState(() => secondsTo(until));
  useEffect(() => {
    const timer = setInterval(() => set(secondsTo(until)), 200);
    return () => clearInterval(timer);
  }, [until]);
  return <span aria-live="off">{left === 1 ? '1 second' : `${left} seconds`}</span>;
}

/** For a press that takes its button away: the focus goes to the part of the page around it. */
export function keepPlace(button: Element) {
  const part = button.closest<HTMLElement>('section, main');
  if (part) part.tabIndex = -1;
  part?.focus({ preventScroll: true });
}

export const TryAgain = ({ again }: { again: () => void }) => (
  <Button
    className="nk-btn-s"
    onClick={({ currentTarget }) => {
      keepPlace(currentTarget);
      again();
    }}
  >
    Try again
  </Button>
);

type Props = {
  problem: Problem;
  action?: ReactNode;
  /** Only a page with a form can say that the input is still here. */
  form?: boolean;
  className?: string;
};

/** What to do next. */
export function Next({ problem, form }: Pick<Props, 'problem' | 'form'>) {
  const [, next] = textOf(problem.kind);
  // Two elements: React cannot take away a text that the browser has translated
  return problem.until ? (
    <span key="wait">
      Try again in <Countdown until={problem.until} />.
    </span>
  ) : (
    <span key="next">{form && next === AGAIN ? `Your input is still here. ${next}` : next}</span>
  );
}

export const Trouble = ({ problem, action, form, className }: Props) => (
  <Notice
    kind="fail"
    title={textOf(problem.kind)[0]}
    action={action}
    requestId={problem.id}
    className={className}
  >
    <Next problem={problem} form={form} />
  </Notice>
);

export const LATE = 'Still waiting. Testnet or your connection may be slow.';
