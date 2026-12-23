import type { ReactNode } from 'react';
import { Data, Notice } from '@/components/parts';
import type { Attack, AttackRun, Network } from '@/lib/api';
import { checkOf } from '@/lib/checks';
import { minute, short } from '@/lib/format';
import { REPO_PUBLIC } from '@/lib/site';
import { factsOf } from '@/lib/token';

export type Rule = Network['demo_rule']['workflow'];
type Pair = {
  has: ReactNode;
  wants: ReactNode;
  /** The fact on the ticket that shows the difference, if one does. */
  fact?: string;
};

const branch = (ref: unknown) => `${ref}`.replace('refs/heads/', '');

/** What the token has, and what the contract wants instead. */
export function differenceOf(run: AttackRun, rule: Rule): Pair | undefined {
  const { header, claims } = run.input.token;
  const pairs: Record<string, Pair> = {
    'forged-signature': { has: 'A signature, one bit changed', wants: "GitHub's own signature" },
    'edited-claims': {
      has: (
        <>
          Repository ID <Data>{claims.repository_id}</Data>
        </>
      ),
      wants: 'The ID that GitHub signed',
    },
    'borrowed-key-id': {
      has: 'A signature by another key',
      wants: "A signature by GitHub's key",
    },
    'unknown-key': {
      has: (
        <>
          A key named <Data>{header.kid}</Data>
        </>
      ),
      wants: "One of GitHub's keys",
    },
    'alg-none': {
      has: (
        <>
          Algorithm <Data>{header.alg}</Data>
        </>
      ),
      wants: (
        <>
          Algorithm <Data>RS256</Data>
        </>
      ),
    },
    'other-repository': {
      has: (
        <>
          Repository <Data>{claims.repository}</Data>
        </>
      ),
      wants: (
        <>
          Repository <Data>{rule.repository}</Data>
        </>
      ),
      fact: 'Repository',
    },
    'other-environment': {
      has: (
        <>
          Environment <Data>{claims.environment}</Data>
        </>
      ),
      wants: (
        <>
          Environment <Data>{rule.environment}</Data>
        </>
      ),
      fact: 'Environment',
    },
    'other-workflow': {
      has: (
        <>
          Workflow <Data>{factsOf(claims).workflow}</Data>
        </>
      ),
      wants: (
        <>
          Workflow <Data>{rule.file}</Data>
        </>
      ),
      fact: 'Workflow',
    },
    'other-branch': {
      has: (
        <>
          Branch <Data>{branch(claims.ref)}</Data>
        </>
      ),
      wants: (
        <>
          Branch <Data>{branch(rule.ref)}</Data>
        </>
      ),
    },
    rerun: {
      has: (
        <>
          Attempt <Data>{claims.run_attempt}</Data>
        </>
      ),
      wants: (
        <>
          Attempt <Data>1</Data>
        </>
      ),
    },
    retarget: {
      has: (
        <>
          Approval for <Data>{short(factsOf(claims).hash)}</Data>
        </>
      ),
      wants: (
        <>
          Approval for <Data>{short(run.input.hash)}</Data>
        </>
      ),
      fact: 'Approves',
    },
    replay: {
      has: (
        <>
          Expiry <Data>{minute(Number(claims.exp))}</Data>
        </>
      ),
      wants: (
        <>
          Expiry after <Data>{minute(run.ran_at)}</Data>
        </>
      ),
    },
  };
  return pairs[run.attack_id];
}

/** Nobody but us can open an issue while the repository is private. */
const REPORT = REPO_PUBLIC ? ' Please open an issue with the ledger number.' : '';

type Props = { run: AttackRun; expected: Attack['expected']; difference?: Pair };

/** The answer of the contract in words. */
export function Verdict({ run, expected, difference }: Props) {
  if (run.outcome === 'accepted' || !run.error)
    return (
      <Notice kind="fail" title="The contract accepted this token.">
        That should not happen.{REPORT}
      </Notice>
    );
  if (!run.matches_expected)
    return (
      <Notice kind="fail" title="Refused, but not where we expected.">
        Expected {expected.code}, got {run.error.code}.{REPORT}
      </Notice>
    );
  return (
    <>
      <h2 className="nk-heading">Refused at check {checkOf(run.error.code)} of 21.</h2>
      <p>
        {run.error.code} {run.error.name}
      </p>
      {difference && (
        <dl className="cmp">
          <dt>This token has</dt>
          <dd>{difference.has}</dd>
          <dt>The contract wants</dt>
          <dd>{difference.wants}</dd>
        </dl>
      )}
    </>
  );
}
