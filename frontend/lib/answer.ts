import type { Attack, AttackRun, Network } from './api';
import { checkOf, type State } from './checks';
import { minute, short } from './format';
import { REPO_PUBLIC } from './site';
import { factsOf } from './token';

export type Rule = Network['demo_rule']['workflow'];

/** Words, and the value that they name. */
export type Side = readonly [words: string, value?: string | number];
type Difference = {
  has: Side;
  wants: Side;
  /** The fact on the ticket that shows the difference, if one does. */
  fact?: string;
};

const branch = (ref: unknown) => `${ref}`.replace('refs/heads/', '');

/** What the token has, and what the contract wants instead. Written as parts of a sentence. */
export function differenceOf(run: AttackRun, rule: Rule): Difference | undefined {
  const { header, claims } = run.input.token;
  const { workflow, hash } = factsOf(claims);
  const all: Record<string, Difference> = {
    'forged-signature': {
      has: ['a signature with one bit changed'],
      wants: ["GitHub's own signature"],
    },
    'edited-claims': {
      has: ['repository ID', claims.repository_id],
      wants: ['the ID that GitHub signed'],
    },
    'borrowed-key-id': {
      has: ['a signature by another key'],
      wants: ["a signature by GitHub's key"],
    },
    'unknown-key': { has: ['a key named', header.kid], wants: ["one of GitHub's keys"] },
    'alg-none': { has: ['algorithm', header.alg], wants: ['algorithm', 'RS256'] },
    'other-repository': {
      has: ['repository', claims.repository],
      wants: ['repository', rule.repository],
      fact: 'Repository',
    },
    'other-environment': {
      has: ['environment', claims.environment],
      wants: ['environment', rule.environment],
      fact: 'Environment',
    },
    'other-workflow': {
      has: ['workflow', workflow],
      wants: ['workflow', rule.file],
      fact: 'Workflow',
    },
    'other-branch': {
      has: ['branch', branch(claims.ref)],
      wants: ['branch', branch(rule.ref)],
    },
    rerun: { has: ['attempt', claims.run_attempt], wants: ['attempt', 1] },
    retarget: {
      has: ['approval for', short(hash)],
      wants: ['approval for', short(run.input.hash)],
      fact: 'Approves',
    },
    replay: {
      has: ['expiry', minute(Number(claims.exp))],
      wants: ['expiry after', minute(run.ran_at)],
    },
  };
  return all[run.attack_id];
}

/** What the ticket shows of an answer. */
export function stateOf(run?: AttackRun): State {
  const refused = run?.outcome === 'rejected' && run.error ? checkOf(run.error.code) : 0;
  return refused ? { refused } : run?.outcome === 'accepted' ? 21 : 0;
}

export const asExpected = (run?: AttackRun) => run?.outcome === 'rejected' && run.matches_expected;

/** An answer that nobody expected: what happened, and what should have. */
export const oddOf = (run: AttackRun, expected: Attack['expected']) =>
  asExpected(run)
    ? undefined
    : run.outcome === 'accepted' || !run.error
      ? (['The contract accepted this token.', 'That should not happen.'] as const)
      : ([
          'Refused, but not where we expected.',
          `Expected ${expected.code}, got ${run.error.code}.`,
        ] as const);

export const REUSED = 'The server reuses an answer for 30 seconds.';

/** Nobody but us can open an issue while the repository is private. */
export const REPORT = REPO_PUBLIC ? 'Please open an issue with the ledger number.' : '';
