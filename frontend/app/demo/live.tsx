import { Icon, type IconName } from '@/components/icon';
import { Data } from '@/components/parts';
import { short } from '@/lib/format';
import type { Live } from '@/lib/live';

/** What the blue field says while a visitor waits for a release: a title, and a text under it. */
export function wordsOf(
  { stage, run, mine, job }: Live,
  /** Of the new release. */
  ledger?: number,
  /** The run whose build the contract has now. */
  now?: string,
): [title: string, text: string] | undefined {
  switch (stage) {
    case 'waiting':
      return [
        'Submit the issue on GitHub.',
        'It is open in the other tab. This page shows the run as soon as it starts.',
      ];
    case 'queued':
      return [
        'Waiting for a GitHub runner.',
        mine ? `Your issue started run ${run}.` : `Run ${run} was already on its way.`,
      ];
    case 'build':
      return ['Building the contract.', 'From the newest commit of main, with no key in reach.'];
    case 'release':
    case 'sent':
      return [
        'GitHub signs, Stellar checks.',
        'The run asks GitHub for a token for this one call and sends it to testnet.',
      ];
    case 'done':
    case 'shared': {
      const shared = ' Visitors within five minutes share a release, so your issue gets this one.';
      return [
        `Upgraded in ledger ${ledger}.`,
        `The contract accepted GitHub's signature after 21 checks.${stage === 'shared' ? shared : ''}`,
      ];
    }
    case 'failed':
      return [
        `The run failed in the job ${job}.`,
        `Open the run on GitHub to see the reason.${now ? ` The contract still runs the build of run ${now}.` : ''}`,
      ];
  }
}

type Kind = 'passed' | 'running' | 'waiting' | 'queued' | 'failed';
const WORDS: Record<Kind, [IconName, string]> = {
  passed: ['check', 'Passed'],
  running: ['dot', 'Running'],
  waiting: ['ring', 'Queued'],
  queued: ['ring', 'Queued'],
  failed: ['triangle-alert', 'Failed'],
};
const STEPS = ['Queued', 'Build', 'Release', 'On chain'];
const AT = { queued: 0, build: 1, release: 2, sent: 3, done: 4, shared: 4 };

/** The step that a run is at, from 0. Four: all of them are over. */
export const stepOf = ({ stage, job }: Live) =>
  stage === 'failed'
    ? job === 'build'
      ? AT.build
      : AT.release
    : stage && stage !== 'waiting'
      ? AT[stage]
      : undefined;

export function Track({ at, failed }: { at: number; failed: boolean }) {
  const kindOf = (i: number): Kind =>
    i < at ? 'passed' : i > at ? 'queued' : failed ? 'failed' : i ? 'running' : 'waiting';
  return (
    <ol className="nk-track nk-f-white" aria-label="Steps of the run">
      {STEPS.map((name, i) => {
        const kind = kindOf(i);
        const [icon, word] = WORDS[kind];
        return (
          <li key={name} className={`is-${kind}`}>
            <span className="b">
              <i />
            </span>
            <span className="t">{name}</span>
            <span className="s">
              <Icon name={icon} size={14} />
              {word}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** GitHub signs for this run, and the contract checks it. */
export const Beam = ({ run, contract }: { run?: string; contract: string }) => (
  <div className="nk-beam">
    <div className="node">
      <strong>GitHub</strong>
      <Data>run {run}</Data>
    </div>
    <div className="w">
      <i />
    </div>
    <div className="node">
      <strong>Stellar</strong>
      <Data>{short(contract)}</Data>
    </div>
  </div>
);
