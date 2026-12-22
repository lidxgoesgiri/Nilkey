'use client';

import { type ReactNode, useEffect, useState } from 'react';
import type { Problem } from '@/lib/api';
import { Notice } from './parts';

const AGAIN = 'Try again in a moment.';

/** What happened, then what to do. The keys are the problem types of the API, and `offline`. */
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
    'Check the address, or give the contract one of these two functions.',
  ],
  'rate-limited': ['Too many requests from your network.', AGAIN],
  internal: ['Something went wrong on our server.', AGAIN],
  'upstream-failed': ['The Stellar node or GitHub did not answer.', AGAIN],
  'upstream-timeout': ['Testnet or GitHub took too long to answer.', AGAIN],
  offline: ['You are offline.', 'This page continues when the connection is back.'],
};
const UNKNOWN = TEXTS['upstream-failed'] as [string, string];
export const textOf = (kind: string) => TEXTS[kind] ?? UNKNOWN;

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

type Props = {
  problem: Problem;
  action?: ReactNode;
  /** Only a page with a form can say that the input is still here. */
  form?: boolean;
  className?: string;
};

export function Trouble({ problem, action, form, className }: Props) {
  const [title, next] = textOf(problem.kind);
  const ours = problem.kind === 'internal' || next === UNKNOWN[1];
  return (
    <Notice kind="fail" title={title} action={action} requestId={problem.id} className={className}>
      {problem.until ? (
        <>
          Try again in <Countdown until={problem.until} />.
        </>
      ) : (
        `${form && ours ? 'Your input is still here. ' : ''}${next}`
      )}
    </Notice>
  );
}

export const LATE = 'Still waiting. Testnet or your connection may be slow.';
